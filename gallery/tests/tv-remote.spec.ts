import { test, expect, type Page } from '@playwright/test';
import { sampleVideos } from './fixtures/sample-videos.js';
import { FAKE_YT } from './fixtures/fake-youtube.js';

// A phone linked to a TV that has the gallery open (server/play-on-tv.php
// between them; its own test is server/play-on-tv.test.php).
const KEY = 'ab'.repeat(16);
const [FIRST, SECOND] = sampleVideos;
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };

async function mock(page: Page) {
	await page.route('**/videos.json*', (route) => route.fulfill({ json: sampleVideos }));
	await page.route('**youtube-nocookie.com/embed/**', (route) => route.fulfill({ contentType: 'text/html', body: FAKE_YT }));
}

/** The server as a TV sees it. `send` is what a phone would leave for the TV. */
async function server(page: Page, key: string | null = KEY) {
	await mock(page);
	if (key) await page.addInitScript((k) => localStorage.setItem('tvKey', k), key);
	const requests: Record<string, any>[] = [];
	const waiting: object[] = [];
	let n = 0;
	let answer = () => {};
	let connected = false;
	await page.route('**/play-on-tv.php', async (route) => {
		if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
		const request = route.request().postDataJSON();
		requests.push(request);
		if (request.action === 'tv-code') return route.fulfill({ headers, json: { code: '482913' } });
		if (request.action !== 'tv-wait') return route.fulfill({ headers, json: {} });
		if (!waiting.length && request.connected === connected) await new Promise<void>((resolve) => (answer = resolve));
		await route.fulfill({ headers, json: { commands: waiting.splice(0), connected } }).catch(() => {});
	});
	return {
		requests,
		of: (action: string) => requests.filter((r) => r.action === action),
		state: () => requests.filter((r) => r.action === 'tv-state').at(-1)?.state,
		connect(is: boolean) {
			connected = is;
			answer();
		},
		send(command: object) {
			waiting.push({ id: `c${++n}`, ...command });
			answer();
		}
	};
}
const player = (page: Page) => page.frames().find((f) => f.url().includes('/embed/'))!;
const received = (page: Page) =>
	player(page).evaluate(() => (window as any).received.map((m: any) => (m.args?.length ? `${m.func} ${m.args[0]}` : m.func)));
async function yt(page: Page, state: number, time?: number) {
	await expect.poll(() => player(page)?.evaluate(() => typeof (window as any).setState)).toBe('function');
	await player(page).evaluate(([s, t]) => {
		(window as any).setState(s);
		if (t !== undefined) (window as any).setTime(t, 200);
	}, [state, time] as const);
}

const TVS = {
	'gallery on a TV': { path: '/?tv=1', phone: (p: Page) => p.getByRole('button', { name: 'Phone' }).click(), ready: '.tv-card' },
	'Samsung page': {
		path: '/samsung-tv/index.html',
		phone: async (p: Page) => {
			for (const k of ['ArrowLeft', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'Enter']) await p.keyboard.press(k);
		},
		ready: '.memory-main.focused'
	}
};
for (const [name, tv] of Object.entries(TVS)) test.describe(name, () => {
	const open = async (page: Page) => {
		await page.goto(tv.path);
		await expect(page.locator(tv.ready).first()).toBeVisible();
	};
	const playing = (page: Page, id: string) => expect(page.locator(`iframe[src*="/embed/${id}"]`)).toBeAttached();

	test('asks nothing until a phone is to be linked, then shows a code', async ({ page }) => {
		const api = await server(page, null);
		await open(page);
		await page.waitForTimeout(500);
		expect(api.requests).toEqual([]);
		await tv.phone(page);
		await expect(page.getByText('482 913')).toBeVisible();
		expect(api.of('tv-code')[0].tv).toMatch(/^[0-9a-f]{32}$/);
		await expect.poll(() => api.of('tv-wait').length).toBe(1);
		api.send({ do: 'linked' });
		await expect(page.getByText('Your phone is linked')).toBeVisible();
	});

	test('plays what a phone sends, and obeys it', async ({ page }) => {
		const api = await server(page);
		await open(page);
		await expect.poll(() => api.of('tv-wait').length).toBe(1);
		api.send({ do: 'play', videoId: FIRST.id });
		await playing(page, FIRST.id);
		await yt(page, 1, 50);
		await expect.poll(api.state).toMatchObject({ videoId: FIRST.id, title: FIRST.title, is: 'playing', duration: 200, queued: 0 });
		expect(api.state().time).toBeGreaterThanOrEqual(50);
		// The next question tells the server that the command arrived.
		expect(api.of('tv-wait')[1].got).toEqual(['c1']);

		api.send({ do: 'pause' });
		await expect.poll(() => received(page)).toContain('pauseVideo');
		await yt(page, 2);
		await expect.poll(() => api.state().is).toBe('paused');
		api.send({ do: 'skip', by: -10 });
		await expect.poll(async () => (await received(page)).filter((c: string) => /^seekTo 4\d/.test(c)).length).toBe(1);
		api.send({ do: 'seek', to: 150 });
		await expect.poll(() => received(page)).toContain('seekTo 150');
		await expect.poll(() => api.state().time).toBe(150);
	});

	test('plays the queue one after the other', async ({ page }) => {
		const api = await server(page);
		await open(page);
		api.send({ do: 'play', videoId: FIRST.id });
		await playing(page, FIRST.id);
		await yt(page, 1);
		api.send({ do: 'queue', videoId: SECOND.id });
		await expect.poll(() => api.state()?.queued).toBe(1);
		await playing(page, FIRST.id);
		await yt(page, 0);
		await playing(page, SECOND.id);
		await expect.poll(api.state).toMatchObject({ videoId: SECOND.id, queued: 0 });
	});

	test('shows that a phone is connected, also over the video', async ({ page }) => {
		const api = await server(page);
		await open(page);
		const strip = page.getByText('Connected to a phone');
		await expect.poll(() => api.of('tv-wait').length).toBe(1);
		await expect(strip).toBeHidden();
		api.connect(true);
		await expect(strip).toBeVisible();
		api.send({ do: 'play', videoId: FIRST.id });
		await playing(page, FIRST.id);
		await yt(page, 1);
		await page.waitForTimeout(3300); // It fills the screen now.
		const box = (await strip.boundingBox())!;
		expect(await page.evaluate(([x, y]) => document.elementsFromPoint(x, y).length > 0, [box.x, box.y])).toBe(true);
		await expect(strip).toBeInViewport();
		api.connect(false);
		await expect(strip).toBeHidden();
	});

	test('a command that comes twice is done once', async ({ page }) => {
		const api = await server(page);
		await open(page);
		api.send({ do: 'play', videoId: FIRST.id });
		await playing(page, FIRST.id);
		await yt(page, 1);
		api.send({ id: 'same', do: 'queue', videoId: SECOND.id });
		await expect.poll(() => api.state()?.queued).toBe(1);
		const asked = api.of('tv-wait').length;
		api.send({ id: 'same', do: 'queue', videoId: SECOND.id });
		await expect.poll(() => api.of('tv-wait').length).toBeGreaterThan(asked);
		await page.waitForTimeout(300);
		expect(api.state().queued).toBe(1);
	});
});

test('Back from videos a phone sent goes to the list', async ({ page }) => {
	const api = await server(page);
	await page.goto('/?tv=1');
	for (const v of [FIRST, SECOND]) {
		api.send({ do: 'play', videoId: v.id });
		await expect(page.locator(`iframe[src*="/embed/${v.id}"]`)).toBeAttached();
	}
	await page.goBack();
	await expect(page.locator('.tv-card').first()).toBeVisible();
	await expect.poll(api.state).toBeNull();
});

test.describe('on the phone', () => {
	const TV = { screenId: `hirt-${KEY}`, name: 'Upstairs' };
	type State = { videoId: string; title: string; is: string; time: number; duration: number; queued: number };
	const state = (v: { id: string; title: string }, more = {}): State =>
		({ videoId: v.id, title: v.title, is: 'playing', time: 65, duration: 200, queued: 0, ...more });

	/** Opens the first video's page and its Play on TV window, with a TV in this state. */
	async function open(page: Page, tv: { on?: boolean; state: State | null }, linked: object[] = [TV]) {
		await mock(page);
		await page.addInitScript((tvs) => localStorage.setItem('linkedTv', JSON.stringify(tvs)), linked);
		const sent: Record<string, any>[] = [];
		await page.route('**/play-on-tv.php', async (route) => {
			if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
			const request = route.request().postDataJSON();
			if (request.action === 'tv-status') return route.fulfill({ headers, json: { on: true, age: 0, ...tv } });
			sent.push(request);
			if (request.action === 'tv-disconnect') return route.fulfill({ headers, json: {} });
			if (tv.on === false) return route.fulfill({ status: 400, headers, json: { code: 'tv-off', message: 'The TV is not answering.' } });
			if (request.action === 'play') tv.state = state(sampleVideos.find((v) => v.id === request.videoId)!);
			if (request.do === 'pause') tv.state!.is = 'paused';
			if (request.do === 'queue') tv.state!.queued++;
			await route.fulfill({ headers, json: request.action === 'pair' ? { ...TV, name: 'TV' } : {} });
		});
		await page.goto(`/video/${FIRST.id}`);
		await page.getByRole('button', { name: 'Play on TV' }).click();
		return { sent, dialog: page.getByRole('dialog') };
	}

	const bar = (page: Page) => page.getByRole('complementary', { name: 'Connected to Upstairs' });
	const did = (sent: Record<string, any>[]) => sent.map((s) => (s.videoId ? `${s.do ?? s.action} ${s.videoId}` : (s.do ?? s.action)));

	test('links with the code, plays, and stays connected', async ({ page }) => {
		const { sent, dialog } = await open(page, { state: null }, []);
		await dialog.getByLabel('TV code').fill('482 913');
		await dialog.getByLabel('Name for this TV').fill('Upstairs');
		await page.keyboard.press('Enter');
		await expect(dialog).toBeHidden();
		await expect(bar(page).getByText('Playing on Upstairs')).toBeVisible();
		await bar(page).getByRole('button', { name: 'Pause on TV' }).click();
		await expect(bar(page).getByText('Paused on Upstairs')).toBeVisible();
		await page.getByRole('button', { name: 'Forward 10 seconds' }).click();
		const place = page.getByRole('main').or(page.locator('.player-wrap')).getByLabel('Place in the video').first();
		const box = (await place.boundingBox())!;
		await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 5 });
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.up();
		// Only where it was let go is sent.
		await expect.poll(() => did(sent)).toEqual(['pair', `play ${FIRST.id}`, 'pause', 'skip', 'seek']);
		expect(sent.at(-1)!.to).toBeGreaterThan(95);
		expect(sent.at(-1)!.to).toBeLessThan(105);
		expect(sent[1].phone).toMatch(/^[0-9a-f]{16}$/);
	});

	test('while connected every tapped video plays on the TV', async ({ page }) => {
		const { sent } = await open(page, { state: null });
		await expect(bar(page)).toContainText(FIRST.title);
		await page.getByRole('link', { name: 'Back to Gallery' }).click();
		await expect(bar(page)).toBeVisible();
		await page.locator('.main-content [role="button"]').filter({ hasText: SECOND.title }).first().click();
		await expect(page).toHaveURL(new RegExp(SECOND.id));
		await expect.poll(() => did(sent)).toEqual([`play ${FIRST.id}`, `play ${SECOND.id}`]);
		await expect(page.locator('iframe')).toHaveCount(0);
		await expect(page.getByRole('button', { name: `Play ${SECOND.title}` })).toHaveCount(0);

		// Going back is not tapping a video, nor is a reload.
		await page.goBack();
		await page.goBack();
		await expect(page).toHaveURL(new RegExp(FIRST.id));
		await page.reload();
		await expect(bar(page)).toBeVisible();
		await page.waitForTimeout(500);
		expect(sent.length).toBe(2);
	});

	test('the TV button disconnects, and videos play here again', async ({ page }) => {
		const { sent } = await open(page, { state: null });
		await expect(bar(page)).toBeVisible();
		await page.getByRole('button', { name: 'Disconnect from TV' }).click();
		await expect(bar(page)).toHaveCount(0);
		await expect.poll(() => did(sent)).toEqual([`play ${FIRST.id}`, 'tv-disconnect']);
		await page.getByRole('button', { name: `Play ${FIRST.title}` }).click();
		await expect(page.locator(`iframe[src*="/embed/${FIRST.id}"]`)).toBeAttached();
		await page.reload();
		await page.waitForTimeout(500);
		await expect(bar(page)).toHaveCount(0);
	});

	test('connecting does not interrupt another video, but offers to', async ({ page }) => {
		const { sent } = await open(page, { state: state(SECOND) });
		await expect(bar(page)).toContainText(SECOND.title);
		expect(did(sent)).toEqual(['tv-connect']);
		await page.getByRole('button', { name: 'Play next' }).click();
		await expect(page.getByText('It will play next.')).toBeVisible();
		await page.getByRole('button', { name: 'Play on Upstairs' }).click();
		await expect(bar(page)).toContainText(FIRST.title);
		expect(did(sent)).toEqual(['tv-connect', `queue ${FIRST.id}`, `play ${FIRST.id}`]);
	});

	test('says when the TV does not have the gallery open', async ({ page }) => {
		const { dialog } = await open(page, { on: false, state: null });
		await expect(dialog.getByText('The TV is not answering.')).toBeVisible();
		await expect(dialog.getByRole('button', { name: 'Try again' })).toBeVisible();
		await expect(bar(page)).toHaveCount(0);
	});

	test('a TV that went off is not connected any more after opening the page again', async ({ page }) => {
		const tv: { on?: boolean; state: State | null } = { state: null };
		await open(page, tv);
		await expect(bar(page)).toBeVisible();
		tv.on = false;
		await expect(bar(page).getByText('Upstairs is not answering')).toBeVisible();
		await page.reload();
		await expect(bar(page)).toHaveCount(0);
	});
});
