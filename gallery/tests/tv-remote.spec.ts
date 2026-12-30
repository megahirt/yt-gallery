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
	await page.route('**/play-on-tv.php', async (route) => {
		if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
		const request = route.request().postDataJSON();
		requests.push(request);
		if (request.action === 'tv-code') return route.fulfill({ headers, json: { code: '482913' } });
		if (request.action !== 'tv-wait') return route.fulfill({ headers, json: {} });
		if (!waiting.length) await new Promise<void>((resolve) => (answer = resolve));
		await route.fulfill({ headers, json: { commands: waiting.splice(0) } }).catch(() => {});
	});
	return {
		requests,
		of: (action: string) => requests.filter((r) => r.action === action),
		state: () => requests.filter((r) => r.action === 'tv-state').at(-1)?.state,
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
			if (tv.on === false) return route.fulfill({ status: 400, headers, json: { code: 'tv-off', message: 'The TV is not answering.' } });
			if (request.action === 'play') tv.state = state(FIRST);
			if (request.do === 'pause') tv.state!.is = 'paused';
			if (request.do === 'queue') tv.state!.queued++;
			await route.fulfill({ headers, json: request.action === 'pair' ? { ...TV, name: 'TV' } : {} });
		});
		await page.goto(`/video/${FIRST.id}`);
		await page.getByRole('button', { name: 'Play on TV' }).click();
		return { sent, dialog: page.getByRole('dialog') };
	}

	test('links with the code, plays, and becomes the remote', async ({ page }) => {
		const { sent, dialog } = await open(page, { state: null }, []);
		await dialog.getByLabel('TV code').fill('482 913');
		await dialog.getByLabel('Name for this TV').fill('Upstairs');
		await page.keyboard.press('Enter');
		await expect(dialog.getByText('On Upstairs')).toBeVisible();
		await dialog.getByRole('button', { name: 'Pause' }).click();
		await expect(dialog.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
		await dialog.getByRole('button', { name: 'Forward 10 seconds' }).click();
		await expect.poll(() => sent.map((s) => s.do ?? s.action)).toEqual(['pair', 'play', 'pause', 'skip']);
		expect(sent[1]).toEqual({ action: 'play', screenId: TV.screenId, videoId: FIRST.id });
	});

	test('does not interrupt another video, but offers to', async ({ page }) => {
		const { sent, dialog } = await open(page, { state: state(SECOND) });
		await expect(dialog.getByText(SECOND.title)).toBeVisible();
		await expect(dialog.getByText('3:20')).toBeVisible();
		expect(sent).toEqual([]);
		await dialog.getByRole('button', { name: 'Play next' }).click();
		await expect(dialog.getByText('It will play next.')).toBeVisible();
		await expect(dialog.getByText('Up next: 1 video')).toBeVisible();
		await dialog.getByRole('button', { name: 'Play now' }).click();
		await expect(dialog.getByRole('button', { name: 'Play now' })).toBeHidden();
		expect(sent.map((s) => s.do ?? s.action)).toEqual(['queue', 'play']);
	});

	test('does not start a video over that is already on', async ({ page }) => {
		const { sent, dialog } = await open(page, { state: state(FIRST) });
		await expect(dialog.getByRole('button', { name: 'Pause' })).toBeVisible();
		await expect(dialog.getByRole('button', { name: 'Play now' })).toBeHidden();
		expect(sent).toEqual([]);
	});

	test('says when the TV does not have the gallery open', async ({ page }) => {
		const { dialog } = await open(page, { on: false, state: null });
		await expect(dialog.getByText('The TV is not answering.')).toBeVisible();
		await expect(dialog.getByRole('button', { name: 'Try again' })).toBeVisible();
	});

	test('stops asking the TV once the window is closed', async ({ page }) => {
		const { dialog } = await open(page, { state: state(FIRST) });
		await expect(dialog.getByText('On Upstairs')).toBeVisible();
		await dialog.getByRole('button', { name: 'Done' }).click();
		let asked = 0;
		page.on('request', (r) => r.url().includes('play-on-tv') && asked++);
		await page.waitForTimeout(3000);
		expect(asked).toBe(0);
	});
});
