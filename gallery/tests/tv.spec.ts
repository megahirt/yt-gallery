import { test, expect, type Page } from '@playwright/test';
import { sampleVideos } from './fixtures/sample-videos.js';
import { FAKE_YT } from './fixtures/fake-youtube.js';
import { glideStep } from '../src/lib/tv-glide.js';

// Most of this is about the list by date, which is the second choice.
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('view:main', 'date')));

/**
 * Intercept the /videos.json request and respond with the provided data.
 * Must be called before page.goto().
 */
export async function mockVideos(page: Page, videos: ReadonlyArray<object> = sampleVideos) {
	await page.route('**/videos.json', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify(videos),
		});
	});
}

test.describe('TV mode switch', () => {
	test.beforeEach(async ({ page }) => {
		await mockVideos(page);
	});

	test('laptop has no data-tv', async ({ page }) => {
		await page.goto('/');
		await expect(page.getByText('Family Vacation 2023').first()).toBeVisible();
		await expect(page.locator('html')).not.toHaveAttribute('data-tv', /.*/);
	});

	test('?tv=1 turns TV mode on', async ({ page }) => {
		await page.goto('/?tv=1');
		await expect(page.locator('html[data-tv]')).toHaveCount(1);
		await expect(page.locator('.tv-version')).toHaveText(/^(dev|v\d.*)$/);
	});

	test('TV mode survives navigation', async ({ page }) => {
		await page.goto('/?tv=1');
		await expect(page.locator('html[data-tv]')).toHaveCount(1);
		await page.goto('/video/vacationVid1');
		await expect(page.locator('html[data-tv]')).toHaveCount(1);
	});

	test('?tv=0 turns it off', async ({ page }) => {
		await page.goto('/?tv=1');
		await expect(page.locator('html[data-tv]')).toHaveCount(1);
		await page.goto('/?tv=0');
		await expect(page.getByText('Family Vacation 2023').first()).toBeVisible();
		await expect(page.locator('html')).not.toHaveAttribute('data-tv', /.*/);
		await page.goto('/');
		await expect(page.getByText('Family Vacation 2023').first()).toBeVisible();
		await expect(page.locator('html')).not.toHaveAttribute('data-tv', /.*/);
	});

	test.describe('TV user agent', () => {
		test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 12) Chrome/120 HirtVideosTV/1.0' });

		test('turns TV mode on', async ({ page }) => {
			await page.goto('/');
			await expect(page.locator('html[data-tv]')).toHaveCount(1);
		});
	});
});

function tvVideo(id: string, uploadDate: string, videoDate: string | null = null) {
	return {
		...sampleVideos[0],
		id,
		url: `https://www.youtube.com/watch?v=${id}`,
		title: `Video ${id}`,
		uploadDate,
		videoDate,
		duration: '1:23',
	};
}

// Enough years and videos that the grid scrolls.
const manyYears = [2024, 2022, 2020, 2018].flatMap((y) =>
	Array.from({ length: 8 }, (_, i) =>
		tvVideo(`v${y}-${i}`, `${y}-0${i + 1}-15T12:00:00Z`, `${y}-0${i + 1}-14T00:00:00Z`)
	)
);

test.describe('TV home', () => {
	test.beforeEach(async ({ page }) => {
		await mockVideos(page, manyYears);
		await page.goto('/?tv=1');
		await expect(page.locator('.tv-card').first()).toBeVisible();
	});

	test('shows none of the laptop controls', async ({ page }) => {
		await expect(page.locator('aside')).toHaveCount(0);
		await expect(page.locator('input[type="search"]')).toHaveCount(0);
		await expect(page.getByTitle('Large grid')).toHaveCount(0);
		await expect(page.locator('.memory-slot')).toHaveCount(0);
		await expect(page.getByText('Sort by')).toHaveCount(0);
	});

	test('groups videos by year, newest first', async ({ page }) => {
		await expect(page.locator('h2.tv-year-heading')).toHaveText(['2024', '2022', '2020', '2018']);
	});

	test('year strip lists exactly the years with videos', async ({ page }) => {
		await expect(page.locator('button.tv-year')).toHaveText(['2024', '2022', '2020', '2018']);
	});

	test('first-column cards point Left at their year', async ({ page }) => {
		for (const year of [2024, 2022, 2020, 2018]) {
			const first = page.locator(`#tv-year-${year} + .tv-grid .tv-card`).first();
			await expect(first).toHaveAttribute('data-tv-left', `button.tv-year[data-year="${year}"]`);
		}
	});

	test('year button points Right at its first video', async ({ page }) => {
		for (const year of [2024, 2022, 2020, 2018]) {
			const sel = await page
				.locator(`button.tv-year[data-year="${year}"]`)
				.getAttribute('data-tv-right');
			expect(sel).toBeTruthy();
			const id = await page.evaluate((s) => document.querySelector(s!)?.getAttribute('data-id'), sel);
			expect(id).toBe(`v${year}-7`);
		}
	});

	test('focusing a year scrolls its heading to the top', async ({ page }) => {
		await page.locator('button.tv-year[data-year="2018"]').focus();
		await expect
			.poll(async () =>
				page.evaluate(() => {
					const h = document.querySelector('#tv-year-2018')!.getBoundingClientRect().top;
					const c = document.querySelector('.tv-scroll')!.getBoundingClientRect().top;
					const d = h - c;
					return d >= -1 && d <= 80;
				})
			)
			.toBe(true);
		await expect(page.locator('button.tv-year[data-year="2018"]')).toHaveAttribute('aria-current', 'true');
	});

	test('Left from a deep card keeps the scroll and Right returns to the card', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 720 });
		const card = page.locator('#tv-year-2022 + .tv-grid .tv-card[data-tv-left]').nth(1);
		const id = await card.getAttribute('data-id');
		await card.focus();
		const before = await page.evaluate(() => document.querySelector('.tv-scroll')!.scrollTop);
		const year = page.locator('button.tv-year[data-year="2022"]');
		await year.focus();
		await expect(year).toBeFocused();
		expect(await page.evaluate(() => document.querySelector('.tv-scroll')!.scrollTop)).toBe(before);
		const sel = await year.getAttribute('data-tv-right');
		expect(await page.evaluate((s) => document.querySelector(s!)?.getAttribute('data-id'), sel)).toBe(id);
	});

	test('moving within the strip still scrolls and Right goes to the first video', async ({ page }) => {
		const card = page.locator('#tv-year-2022 + .tv-grid .tv-card[data-tv-left]').nth(1);
		await card.focus();
		await page.locator('button.tv-year[data-year="2022"]').focus();
		await page.locator('button.tv-year[data-year="2018"]').focus();
		await expect
			.poll(async () =>
				page.evaluate(() => {
					const d =
						document.querySelector('#tv-year-2018')!.getBoundingClientRect().top -
						document.querySelector('.tv-scroll')!.getBoundingClientRect().top;
					return d >= -1 && d <= 80;
				})
			)
			.toBe(true);
		await page.locator('button.tv-year[data-year="2022"]').focus();
		const sel = await page.locator('button.tv-year[data-year="2022"]').getAttribute('data-tv-right');
		expect(await page.evaluate((s) => document.querySelector(s!)?.getAttribute('data-id'), sel)).toBe('v2022-7');
	});

	const FOCUS_CSS = `.tv-card { transition: none !important; }
	.tv-card:focus {
		outline: 5px solid #FFD54F;
		outline-offset: 4px;
		box-shadow: 0 0 0 10px rgba(255,213,79,.35);
		transform: scale(1.04);
	}`;
	// The outline extends 4 + 5 = 9px beyond the border box and the shadow spread
	// is 10px, so the outermost extent is max(9, 10) = 10px (about 10.4px after
	// the 1.04 scale); 15 leaves margin. boundingBox already includes the scale.
	const REACH = 15;

	async function scrollBox(page: Page) {
		return page.evaluate(() => {
			const r = document.querySelector('.tv-scroll')!.getBoundingClientRect();
			const c = document.querySelector('.tv-scroll')!.clientWidth;
			return { left: r.left, top: r.top, right: r.left + c };
		});
	}

	test('focus highlight of a first-column card is not clipped', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 720 });
		await page.addStyleTag({ content: FOCUS_CSS });
		const card = page.locator('.tv-card').first();
		await card.focus();
		const box = (await card.boundingBox())!;
		const sb = await scrollBox(page);
		expect(box.x - REACH).toBeGreaterThanOrEqual(sb.left);
		expect(box.y - REACH).toBeGreaterThanOrEqual(sb.top);
	});

	test('focus highlight of a last-column card is not clipped', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 720 });
		await page.addStyleTag({ content: FOCUS_CSS });
		const card = page.locator('#tv-year-2024 + .tv-grid .tv-card').nth(3);
		await card.focus();
		const box = (await card.boundingBox())!;
		const sb = await scrollBox(page);
		expect(box.x + box.width + REACH).toBeLessThanOrEqual(sb.right);
	});

	test('focus highlight of a card scrolled to the top edge is not clipped', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 720 });
		await page.addStyleTag({ content: FOCUS_CSS });
		const card = page.locator('#tv-year-2020 + .tv-grid .tv-card').first();
		await card.focus();
		await card.evaluate((el) => el.scrollIntoView({ block: 'start' }));
		const box = (await card.boundingBox())!;
		const sb = await scrollBox(page);
		expect(box.y - REACH).toBeGreaterThanOrEqual(sb.top);
	});

	test('OK on a card opens the TV video page', async ({ page }) => {
		const card = page.locator('.tv-card').first();
		const id = await card.getAttribute('data-id');
		await card.focus();
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(new RegExp(`/video/${id}$`));
	});
});

test.describe('TV scrolling', () => {
	test('keeps up while the button is held', () => {
		// A new row, 250 px further, every 50 ms.
		let at = 0;
		let to = 0;
		for (let press = 1; press <= 20; press++) {
			to += 250;
			for (let f = 0; f < 3; f++) {
				const next = glideStep(at, to, 1000 / 60, 660);
				expect(next).toBeGreaterThan(at);
				at = next;
			}
			expect(to - at).toBeLessThanOrEqual(660 * 0.35);
		}
		for (let f = 0; f < 60; f++) at = glideStep(at, to, 1000 / 60, 660);
		expect(at).toBe(to);
	});

	// What the TV app does at each press (tv-nav.js).
	const press = (page: Page, dir: string) =>
		page.evaluate((dir) => {
			const next = document.querySelector<HTMLElement>(document.activeElement!.getAttribute(`data-tv-${dir}`)!)!;
			next.focus({ preventScroll: true });
			next.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
		}, dir);

	for (const view of ['date', 'collection']) {
		test(`${view}: the highlight stays on the screen while pressing down and up`, async ({ page }) => {
			await page.setViewportSize({ width: 1280, height: 720 });
			const lists = manyYears.map((v, i) => ({
				...v,
				playlists: [{ id: `c${i % 8}`, title: `Trip ${i % 8}`, kind: 'trip' }]
			}));
			await mockVideos(page, lists);
			await page.goto(`/?tv=1&view=${view}`);
			await page.locator('.tv-memory-main').focus();
			const top = () => page.locator('.tv-scroll').evaluate((e) => e.scrollTop);
			let before = -1;
			for (let i = 0; i < 7; i++) {
				await press(page, 'down');
				await page.waitForTimeout(60);
				await expect(page.locator('.tv-card:focus')).toBeInViewport({ ratio: 0.5, timeout: 1 });
				if (i > 1) expect(await top()).toBeGreaterThan(before);
				before = await top();
			}
			for (let i = 0; i < 7; i++) await press(page, 'up');
			await expect(page.locator('.tv-memory-main')).toBeFocused();
			await expect.poll(top).toBe(0);
		});
	}

	test('down goes to the last card of a shorter row, then to the next year', async ({ page }) => {
		await mockVideos(page, manyYears.slice(0, 14)); // 8 of 2024, 6 of 2022
		await page.goto('/?tv=1');
		await page.locator('#tv-year-2022 + .tv-grid .tv-card').nth(3).focus();
		await press(page, 'down');
		await expect(page.locator('#tv-year-2022 + .tv-grid .tv-card').nth(5)).toBeFocused();
		await press(page, 'up');
		await press(page, 'up');
		await expect(page.locator('#tv-year-2024 + .tv-grid .tv-card').nth(5)).toBeFocused();
	});
});

test.describe('on the TV itself', () => {
	test.use({
		userAgent: 'Mozilla/5.0 (Linux; Android 12) Chrome/120 HirtVideosTV/1.0',
		viewport: { width: 960, height: 540 },
		isMobile: true,
		deviceScaleFactor: 2
	});

	test('is laid out 1280 wide, and a row of videos shows below the memory', async ({ page }) => {
		await mockVideos(page, manyYears);
		await page.goto('/?view=collection');
		await expect(page.locator('.tv-card').first()).toBeVisible();
		expect(await page.evaluate(() => innerWidth)).toBe(1280);
		await expect(page.locator('.tv-card').first()).toBeInViewport({ ratio: 1 });
	});
});

test.describe('TV remember this', () => {
	test.beforeEach(async ({ page }) => {
		await mockVideos(page, manyYears);
		await page.goto('/?tv=1');
		await expect(page.locator('.tv-card').first()).toBeVisible();
	});

	const memory = (page: Page) => page.getByRole('region', { name: 'Featured memory' });

	test('shows a memory above the first year', async ({ page }) => {
		await expect(memory(page)).toBeVisible();
		await expect(memory(page)).toContainText(/Remember this\?|On this day/);
		const memTop = await memory(page).evaluate((el) => el.getBoundingClientRect().top);
		const yearTop = await page.locator('h2.tv-year-heading').first().evaluate((el) => el.getBoundingClientRect().top);
		expect(memTop).toBeLessThan(yearTop);
	});

	test('OK on the memory opens its video', async ({ page }) => {
		const main = memory(page).locator('.tv-memory-main');
		const id = await main.getAttribute('data-id');
		await main.focus();
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(new RegExp(`/video/${id}$`));
	});

	test('Left from the memory goes to the year strip', async ({ page }) => {
		await expect(memory(page).locator('.tv-memory-main')).toHaveAttribute('data-tv-left', 'button.tv-year');
	});

	test('stays the same until Another memory is pressed', async ({ page }) => {
		const main = memory(page).locator('.tv-memory-main');
		const first = await main.getAttribute('data-id');
		await page.reload();
		await expect(main).toHaveAttribute('data-id', first!);
		await memory(page).getByRole('button', { name: 'Another memory' }).click();
		await expect(main).not.toHaveAttribute('data-id', first!);
		const second = await main.getAttribute('data-id');
		await page.reload();
		await expect(main).toHaveAttribute('data-id', second!);
	});

	test('focusing the newest year scrolls back up to the memory', async ({ page }) => {
		await page.locator('button.tv-year[data-year="2020"]').focus();
		await expect.poll(() => page.locator('.tv-scroll').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
		await page.locator('button.tv-year[data-year="2024"]').focus();
		await expect.poll(() => page.locator('.tv-scroll').evaluate((el) => el.scrollTop)).toBe(0);
		await expect(memory(page)).toBeInViewport();
	});

	test('is hidden while searching', async ({ page }) => {
		await page.goto('/?q=v2022');
		await expect(page.getByRole('heading', { name: /Results for/ })).toBeVisible();
		await expect(memory(page)).toHaveCount(0);
	});
});

test.describe('TV search button', () => {
	test('sits at the top of the year strip', async ({ page }) => {
		await page.addInitScript(() => {
			window.HirtTV = { voiceSearch: () => {} };
		});
		await mockVideos(page, manyYears);
		await page.goto('/?tv=1');
		await expect(page.locator('.tv-card').first()).toBeVisible();
		const first = page.locator('nav.tv-strip > button').first();
		await expect(first).toHaveText('Search');
		const searchBottom = await first.evaluate((el) => el.getBoundingClientRect().bottom);
		const yearTop = await page.locator('button.tv-year').first().evaluate((el) => el.getBoundingClientRect().top);
		expect(searchBottom).toBeLessThanOrEqual(yearTop);
	});
});

test.describe('TV home date grouping', () => {
	test('video without videoDate sits in its upload year', async ({ page }) => {
		await mockVideos(page);
		await page.goto('/?tv=1');
		await expect(page.locator('.tv-card').first()).toBeVisible();
		await expect(page.locator('h2.tv-year-heading')).toHaveText(['2023']);
		await expect(page.locator('#tv-year-2023 + .tv-grid .tv-card[data-id="birthdayVid2"]')).toHaveCount(1);
	});
});

test.describe('TV voice search', () => {
	test.beforeEach(async ({ page }) => {
		await mockVideos(page);
	});

	async function openHome(page: Page) {
		await page.goto('/?tv=1');
		await expect(page.locator('.tv-card').first()).toBeVisible();
	}

	async function voice(page: Page, text: string) {
		await page.evaluate((t) => window.__tvVoiceResult!(t), text);
	}

	test('no voice button without the app bridge', async ({ page }) => {
		await openHome(page);
		await expect(page.getByRole('button', { name: 'Search', exact: true })).toHaveCount(0);
	});

	test('voice button calls the app', async ({ page }) => {
		await page.addInitScript(() => {
			window.__calls = 0;
			window.HirtTV = { voiceSearch: () => window.__calls!++ };
		});
		await openHome(page);
		await page.getByRole('button', { name: 'Search', exact: true }).click();
		expect(await page.evaluate(() => window.__calls)).toBe(1);
	});

	test('each word matches somewhere', async ({ page }) => {
		await openHome(page);
		await voice(page, 'grandma birthday party');
		await expect(page).toHaveURL(/q=/);
		await expect(page.getByRole('heading', { name: 'Results for “grandma birthday party”' })).toBeVisible();
		await expect(page.locator('.tv-card')).toHaveCount(1);
		await expect(page.locator('.tv-card')).toContainText("Grandma's Birthday Party");
	});

	test('filler words and punctuation are ignored', async ({ page }) => {
		await openHome(page);
		await voice(page, "Grandma's birthday!");
		await expect(page.getByText('Results for “Grandma\'s birthday!”')).toBeVisible();
		await expect(page.locator('.tv-card')).toHaveCount(1);
		await expect(page.locator('.tv-card')).toContainText("Grandma's Birthday Party");
	});

	test('curly apostrophes in video fields still match', async ({ page }) => {
		await mockVideos(page, [{ ...sampleVideos[0], id: 'curly1', title: 'Grandma’s Birthday', description: '', tags: [], playlists: [] }]);
		await openHome(page);
		await voice(page, "grandma's");
		await expect(page.locator('.tv-card')).toHaveCount(1);
		await expect(page.locator('.tv-card')).toContainText('Grandma’s Birthday');
	});

	test('words can come from different fields', async ({ page }) => {
		await openHome(page);
		await voice(page, 'beach vacations');
		await expect(page.getByText('Results for “beach vacations”')).toBeVisible();
		await expect(page.locator('.tv-card', { hasText: 'Family Vacation 2023' })).toHaveCount(1);
	});

	test('all words must match', async ({ page }) => {
		await openHome(page);
		await voice(page, 'christmas grandma');
		await expect(page.getByText('No videos found for “christmas grandma”')).toBeVisible();
		await expect(page.locator('.tv-card')).toHaveCount(0);
	});

	test('filler words are dropped', async ({ page }) => {
		await openHome(page);
		await voice(page, 'the grandma party at my birthday');
		await expect(page.getByText('Results for “the grandma party at my birthday”')).toBeVisible();
		await expect(page.locator('.tv-card')).toHaveCount(1);
		await expect(page.locator('.tv-card')).toContainText("Grandma's Birthday Party");
	});

	test('a phrase of only filler words is matched whole', async ({ page }) => {
		await openHome(page);
		await voice(page, 'the');
		await expect(page.getByText('Results for “the”')).toBeVisible();
		// Only the vacation video contains "the" ("to the beach").
		await expect(page.locator('.tv-card')).toHaveCount(1);
		await expect(page.locator('.tv-card')).toContainText('Family Vacation 2023');
	});

	test('year strip only lists years with results', async ({ page }) => {
		await page.unroute('**/videos.json');
		await mockVideos(page, [...sampleVideos, tvVideo('old2015', '2015-05-01T12:00:00Z', '2015-05-01T00:00:00Z')]);
		await openHome(page);
		await expect(page.locator('button.tv-year')).toHaveText(['2023', '2015']);
		await voice(page, 'christmas');
		await expect(page.getByText('Results for “christmas”')).toBeVisible();
		await expect(page.locator('button.tv-year')).toHaveText(['2023']);
		await expect(page.locator('h2.tv-year-heading')).toHaveText(['2023']);
	});

	for (const [words, found] of [['christmas', 1], ['christmas grandma', 0]] as const) {
		test(`Clear search shows all videos again (${found} found)`, async ({ page }) => {
			await openHome(page);
			await voice(page, words);
			await expect(page.locator('.tv-card')).toHaveCount(found);
			if (found) await expect(page.locator('.tv-card')).toHaveAttribute('data-tv-up', '.tv-clear');
			await page.getByRole('button', { name: 'Clear search' }).click();
			await expect(page.getByRole('button', { name: 'Clear search' })).toHaveCount(0);
			await expect(page.locator('.tv-card')).toHaveCount(sampleVideos.length);
		});
	}

	test('Back clears the search', async ({ page }) => {
		await openHome(page);
		await voice(page, 'christmas');
		await expect(page.getByText('Results for “christmas”')).toBeVisible();
		await expect(page.locator('.tv-card')).toHaveCount(1);
		await page.goBack();
		await expect(page.getByText('Results for')).toHaveCount(0);
		await expect(page.locator('.tv-card')).toHaveCount(sampleVideos.length);
	});
});

test.describe('TV video page', () => {
	test.beforeEach(async ({ page }) => {
		await mockVideos(page);
		await page.route('**youtube-nocookie.com/embed/**', (route) =>
			route.fulfill({ status: 200, contentType: 'text/html', body: FAKE_YT })
		);
		await page.clock.install();
	});

	async function ytState(page: Page, n: number, kind?: 'infoDelivery' | 'initialDelivery') {
		const frame = page.frames().find((f) => f.url().includes('youtube-nocookie.com/embed'));
		if (!frame) throw new Error('no embed frame');
		await frame.evaluate(
			([s, k]) => (window as unknown as { setState(n: number, k?: string): void }).setState(s as number, k as string),
			[n, kind]
		);
	}

	async function playerReady(page: Page) {
		await expect(page.locator('.tv-player iframe')).toBeVisible();
		await expect.poll(() =>
			page.frames().find((f) => f.url().includes('youtube-nocookie.com/embed'))
				?.evaluate(() => typeof (window as unknown as { setState?: unknown }).setState)
		).toBe('function');
	}

	async function openVideo(page: Page, id = 'vacationVid1') {
		await page.goto('/?tv=1');
		await expect(page.locator('.tv-card').first()).toBeVisible();
		await page.goto(`/video/${id}`);
		await expect(page.locator('.tv-video')).toBeVisible();
		await expect(page.locator('.tv-player iframe')).toBeVisible();
		await expect.poll(() => page.frames().some((f) => f.url().includes('youtube-nocookie.com/embed'))).toBe(true);
		await expect.poll(() =>
			page.frames().find((f) => f.url().includes('youtube-nocookie.com/embed'))!
				.evaluate(() => typeof (window as unknown as { setState?: unknown }).setState)
		).toBe('function');
	}

	const expanded = (page: Page, v: 'true' | 'false') =>
		expect(page.locator('.tv-video')).toHaveAttribute('data-expanded', v);

	async function expand(page: Page) {
		await ytState(page, 1);
		await page.clock.runFor(3100);
		await expanded(page, 'true');
	}

	test('shows only the player and details', async ({ page }) => {
		await openVideo(page);
		await expect(page.getByRole('heading', { name: 'Family Vacation 2023' })).toBeVisible();
		await expect(page.getByText('Filmed July 10, 2023')).toBeVisible();
		await expect(page.getByText('Our summer trip to the beach. Fun in the sun!')).toBeVisible();
		await expect(page.locator('.tv-video').getByText('Vacations')).toBeVisible();
		for (const name of ['Back to Gallery', 'Share', 'Watch on YouTube', 'Previous', 'Next', 'More from']) {
			await expect(page.getByRole('link', { name })).toHaveCount(0);
			await expect(page.getByRole('button', { name })).toHaveCount(0);
		}
		await expect(page.getByText('More from')).toHaveCount(0);
		const focusable = page.locator('.tv-video').locator('a[href], button, [tabindex]:not([tabindex="-1"])');
		await expect(focusable).toHaveCount(1);
		await expect(focusable.first()).toHaveClass(/tv-player/);
	});

	test('autoplays', async ({ page }) => {
		await openVideo(page);
		const src = await page.locator('.tv-player iframe').getAttribute('src');
		expect(src).toMatch(/autoplay=1/);
		expect(src).toMatch(/enablejsapi=1/);
		expect(src).toMatch(/cc_load_policy=0/);
		expect(src).toContain('https://www.youtube-nocookie.com/embed/vacationVid1');
	});

	test('turns captions off each time playing starts', async ({ page }) => {
		await openVideo(page);
		const frame = page.frames().find((f) => f.url().includes('youtube-nocookie.com/embed'))!;
		const unloads = () =>
			frame.evaluate(() =>
				(window as unknown as { received: { func: string; args: string[] }[] }).received
					.filter((m) => m.func === 'unloadModule')
					.map((m) => m.args[0])
			);
		expect(await unloads()).toEqual([]);
		await ytState(page, 1);
		await expect.poll(unloads).toEqual(['captions', 'cc']);
		await ytState(page, 2);
		await ytState(page, 1);
		await expect.poll(unloads).toEqual(['captions', 'cc', 'captions', 'cc']);
	});

	test('expands after 3 seconds of playing', async ({ page }) => {
		await openVideo(page);
		await expanded(page, 'false');
		await ytState(page, 1);
		await page.clock.runFor(2900);
		await expanded(page, 'false');
		await page.clock.runFor(200);
		await expanded(page, 'true');
	});

	test('pause collapses', async ({ page }) => {
		await openVideo(page);
		await expand(page);
		await ytState(page, 2);
		await expanded(page, 'false');
		await expect(page.getByRole('heading', { name: 'Family Vacation 2023' })).toBeVisible();
	});

	test('play again expands after another 3 s', async ({ page }) => {
		await openVideo(page);
		await expand(page);
		await ytState(page, 2);
		await expanded(page, 'false');
		await ytState(page, 1);
		await page.clock.runFor(2900);
		await expanded(page, 'false');
		await page.clock.runFor(200);
		await expanded(page, 'true');
	});

	test('pausing during the wait restarts the timer', async ({ page }) => {
		await openVideo(page);
		await ytState(page, 1);
		await page.clock.runFor(2000);
		await ytState(page, 2);
		await ytState(page, 1);
		await page.clock.runFor(2000);
		await expanded(page, 'false');
		await page.clock.runFor(1100);
		await expanded(page, 'true');
	});

	test('buffering does not collapse', async ({ page }) => {
		await openVideo(page);
		await expand(page);
		await ytState(page, 3);
		await expanded(page, 'true');
	});

	test('ending collapses and stays on the page', async ({ page }) => {
		await openVideo(page);
		await expand(page);
		const url = page.url();
		await ytState(page, 0);
		await expanded(page, 'false');
		expect(page.url()).toBe(url);
	});

	test('opening another video starts fresh', async ({ page }) => {
		await page.goto('/?tv=1');
		await expect(page.locator('.tv-card').first()).toBeVisible();
		await page.locator('.tv-card[data-id="vacationVid1"]').click();
		await expect(page).toHaveURL(/\/video\/vacationVid1$/);
		await playerReady(page);
		await ytState(page, 1);
		await page.clock.runFor(3000);
		await page.evaluate(() => history.back());
		await expect(page.locator('.tv-card').first()).toBeVisible();
		await page.locator('.tv-card[data-id="birthdayVid2"]').click();
		await expect(page).toHaveURL(/\/video\/birthdayVid2$/);
		await playerReady(page);
		await page.clock.runFor(3100);
		await expanded(page, 'false');
		await ytState(page, 1);
		await page.clock.runFor(2900);
		await expanded(page, 'false');
		await page.clock.runFor(200);
		await expanded(page, 'true');
	});

	test('a snapshot that says playing starts the timer', async ({ page }) => {
		await openVideo(page);
		await ytState(page, 1, 'initialDelivery');
		await page.clock.runFor(2900);
		await expanded(page, 'false');
		await page.clock.runFor(200);
		await expanded(page, 'true');
	});

	test('repeated playing messages do not restart the timer', async ({ page }) => {
		await openVideo(page);
		await ytState(page, 1, 'infoDelivery');
		await page.clock.runFor(2000);
		await ytState(page, 1, 'infoDelivery');
		await page.clock.runFor(1100);
		await expanded(page, 'true');
	});

	test('cold load of a video page autoplays and expands', async ({ page }) => {
		await page.goto('/video/vacationVid1?tv=1');
		await expect(page.locator('.tv-player iframe')).toBeVisible();
		await expect.poll(() =>
			page.frames().find((f) => f.url().includes('youtube-nocookie.com/embed'))
				?.evaluate(() => typeof (window as unknown as { setState?: unknown }).setState)
		).toBe('function');
		await ytState(page, 1);
		await page.clock.runFor(3100);
		await expanded(page, 'true');
	});

	async function ytTime(page: Page, t: number, d: number) {
		const frame = page.frames().find((f) => f.url().includes('youtube-nocookie.com/embed'))!;
		await frame.evaluate(
			([a, b]) => (window as unknown as { setTime(t: number, d: number): void }).setTime(a, b),
			[t, d]
		);
	}

	const cover = (page: Page) => page.locator('.tv-cover');
	const progress = (page: Page) => page.locator('.tv-progress');

	test("turns off YouTube's controls, logo, cards and related videos", async ({ page }) => {
		await openVideo(page);
		const src = (await page.locator('.tv-player iframe').getAttribute('src'))!;
		for (const param of ['controls=0', 'disablekb=1', 'fs=0', 'rel=0', 'iv_load_policy=3']) {
			expect(src).toContain(param);
		}
	});

	test('covers the player until it plays, while paused and at the end', async ({ page }) => {
		await openVideo(page);
		await expect(cover(page)).toHaveAttribute('data-state', '-1');
		await expect(page.locator('.tv-cover-thumb')).toHaveAttribute('src', /vacationVid1\/sddefault\.jpg/);
		await ytState(page, 1);
		await expect(page.locator('.tv-cover-thumb')).toHaveCount(0);
		await expect(page.locator('.tv-cover-icon')).toHaveCount(0);
		await ytState(page, 2);
		await expect(cover(page)).toHaveAttribute('data-state', '2');
		await expect(page.locator('.tv-cover-icon')).toBeVisible();
		await ytState(page, 0);
		await expect(page.locator('.tv-cover-thumb')).toBeVisible();
	});

	test('shows progress, and the time after playing starts or a skip', async ({ page }) => {
		await openVideo(page);
		await ytState(page, 1);
		await ytTime(page, 30, 120);
		await expect(page.locator('.tv-progress-now')).toHaveText('0:30');
		await expect(page.locator('.tv-progress-total')).toHaveText('2:00');
		await expect(progress(page)).toHaveAttribute('data-show-time', 'true');
		await page.clock.runFor(4500);
		await expect(progress(page)).toHaveAttribute('data-show-time', 'false');
		await expect(page.locator('.tv-progress-track')).toBeVisible();
		const fill = await page.locator('.tv-progress-fill').evaluate((el) => parseFloat(el.style.width));
		expect(fill).toBeGreaterThan(25);
		expect(fill).toBeLessThan(35);
		// The remote skips: the player reports a position far from the expected one.
		await ytTime(page, 90, 120);
		await expect(progress(page)).toHaveAttribute('data-show-time', 'true');
		await expect(page.locator('.tv-progress-now')).toHaveText('1:30');
		await page.clock.runFor(4500);
		await expect(progress(page)).toHaveAttribute('data-show-time', 'false');
		await ytState(page, 2);
		await expect(progress(page)).toHaveAttribute('data-show-time', 'true');
	});

	test('uses the listed length before the player reports one', async ({ page }) => {
		await mockVideos(page, sampleVideos.map((v) => ({ ...v, duration: '3:45' })));
		await openVideo(page);
		await expect(page.locator('.tv-progress-total')).toHaveText('3:45');
	});

	test('keeps asking the player to start until the video moves, then leaves pauses alone', async ({ page }) => {
		await openVideo(page);
		const frame = page.frames().find((f) => f.url().includes('youtube-nocookie.com/embed'))!;
		const plays = () =>
			frame.evaluate(
				() =>
					(window as unknown as { received: { func: string }[] }).received.filter((m) => m.func === 'playVideo').length
			);
		// Loaded but not started (cued), then stuck paused at the very start.
		await ytState(page, 5);
		await page.clock.runFor(1100);
		await expect.poll(plays).toBeGreaterThan(0);
		const before = await plays();
		await ytState(page, 2);
		await page.clock.runFor(1100);
		await expect.poll(plays).toBeGreaterThan(before);
		// Once it is moving, a pause stays a pause.
		await ytState(page, 1);
		await ytTime(page, 3, 120);
		await expect(page.locator('.tv-progress-now')).toHaveText('0:03');
		const started = await plays();
		await ytState(page, 2);
		await expect(cover(page)).toHaveAttribute('data-state', '2');
		await page.clock.runFor(5000);
		expect(await plays()).toBe(started);
	});

	test('clicking the player plays and pauses it', async ({ page }) => {
		await openVideo(page);
		const frame = page.frames().find((f) => f.url().includes('youtube-nocookie.com/embed'))!;
		const commands = () =>
			frame.evaluate(() =>
				(window as unknown as { received: { func: string }[] }).received
					.map((m) => m.func)
					.filter((f) => f === 'playVideo' || f === 'pauseVideo')
			);
		await ytState(page, 1);
		await ytTime(page, 5, 120);
		await expect(page.locator('.tv-progress-now')).toHaveText('0:05');
		await frame.evaluate(() => ((window as unknown as { received: object[] }).received = []));
		await cover(page).click();
		await expect.poll(commands).toEqual(['pauseVideo']);
		await ytState(page, 2);
		await cover(page).click();
		await expect.poll(commands).toEqual(['pauseVideo', 'playVideo']);
	});
});

test.describe('laptop video page', () => {
	test('is unchanged', async ({ page }) => {
		await mockVideos(page);
		await page.goto('/video/vacationVid1');
		await expect(page.getByRole('link', { name: /Back to Gallery/ })).toBeVisible();
		await expect(page.getByRole('button', { name: /Play Family Vacation 2023/ })).toBeVisible();
		await expect(page.locator('iframe')).toHaveCount(0);
		await expect(page.locator('.tv-video')).toHaveCount(0);
	});
});
