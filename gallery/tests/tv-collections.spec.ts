import { test, expect, type Page } from '@playwright/test';
import { sampleVideos } from './fixtures/sample-videos.js';

// Two kinds of collection, one of them long, and a video in none.
const trip = (n: number) => ({ id: `c-trip${n}`, title: `Trip ${n}`, kind: 'trip' });
const video = (id: string, year: number, playlists: object[]) => ({
	...sampleVideos[0],
	id,
	title: `Video ${id}`,
	description: '',
	tags: [],
	uploadDate: `${year}-06-01T12:00:00Z`,
	videoDate: `${year}-06-01T00:00:00Z`,
	playlists
});
const videos = [
	...Array.from({ length: 20 }, (_, i) => video(`a${i}`, 2024, [{ ...trip(1), position: i }])),
	...Array.from({ length: 2 }, (_, i) => video(`b${i}`, 2020, [{ ...trip(2), position: i }])),
	...Array.from({ length: 6 }, (_, i) =>
		video(`s${i}`, 2022, [{ id: 'c-show', title: 'The Show', kind: 'series', position: i }])
	),
	video('alone', 2021, [])
];

async function mock(page: Page) {
	await page.route('**/videos.json*', (route) => route.fulfill({ json: videos }));
}

test.describe('TV by collection', () => {
	test.beforeEach(async ({ page }) => {
		await mock(page);
		await page.goto('/?tv=1');
		await expect(page.locator('.tv-card').first()).toBeVisible();
	});

	const row = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
	/** The video the app's remote would go to from this card. */
	const goes = (page: Page, id: string, dir: string) =>
		page.evaluate(
			([id, dir]) => {
				const sel = document.querySelector(`.tv-card[data-id="${id}"]`)!.getAttribute(`data-tv-${dir}`);
				const to = sel ? document.querySelector(sel) : null;
				return to?.getAttribute('data-id') ?? to?.getAttribute('data-year') ?? null;
			},
			[id, dir]
		);

	test('lists the collections under their kinds, and the rest last', async ({ page }) => {
		await expect(page.locator('h2.tv-year-heading')).toHaveText([
			'Trips & vacations',
			'Series & shows',
			'Not in a collection'
		]);
		await expect(page.locator('button.tv-year')).toHaveText(['Trips', 'Series', 'Others']);
		await expect(page.locator('h3.tv-row-title')).toHaveText([/Trip 1\s+20 videos/, /Trip 2\s+2 videos/, /The Show\s+6 videos/]);
	});

	test('By date lists the years, and is kept', async ({ page }) => {
		await expect(row(page, 'Trip 1')).toBeVisible();
		await page.getByRole('button', { name: 'By date' }).click();
		await expect(page.locator('button.tv-year')).toHaveText(['2024', '2022', '2021', '2020']);
		await page.goto('/?tv=1');
		await expect(page.locator('button.tv-year')).toHaveText(['2024', '2022', '2021', '2020']);
	});

	test('the arrows follow the row and go between rows', async ({ page }) => {
		expect(await goes(page, 'a0', 'right')).toBe('a1');
		expect(await goes(page, 'a1', 'left')).toBe('a0');
		expect(await goes(page, 'a0', 'left')).toBe('trip');
		expect(await goes(page, 'a3', 'down')).toBe('b0');
		// Nothing further: stays.
		expect(await goes(page, 'b1', 'right')).toBe('b1');
		expect(await goes(page, 's0', 'down')).toBe('alone');
		expect(await goes(page, 'alone', 'up')).toBe('s0');
	});

	test('a row grows as it is followed, keeps the next card in view and its place', async ({ page }) => {
		const cards = row(page, 'Trip 1').locator('.tv-card');
		await expect(cards).toHaveCount(8);
		for (let i = 0; i < 12; i++) {
			await cards.nth(i).focus();
			await expect(page.locator(`.tv-card[data-id="a${i + 1}"]`)).toBeInViewport();
		}
		// From the next row, Up returns to where this one was left.
		expect(await goes(page, 'b0', 'up')).toBe('a11');
	});

	test('Back from a video finds the row as it was', async ({ page }) => {
		const cards = row(page, 'Trip 1').locator('.tv-card');
		for (let i = 0; i < 11; i++) await cards.nth(i).focus();
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/\/video\/a10$/);
		await page.goBack();
		await expect(page.locator('.tv-card[data-id="a10"]')).toBeInViewport();
		expect(await goes(page, 'b0', 'up')).toBe('a10');
	});

	test('the list on the left follows the highlight', async ({ page }) => {
		await page.locator('.tv-card[data-id="s2"]').focus();
		await expect(page.locator('button.tv-year[aria-current]')).toHaveText('Series');
	});

	test('a search keeps the view and only the matching rows', async ({ page }) => {
		await page.evaluate(() => window.__tvVoiceResult?.('the show'));
		await expect(page.getByText('Results for “the show”')).toBeVisible();
		await expect(page.locator('h3.tv-row-title')).toHaveCount(1);
		await expect(row(page, 'The Show').locator('.tv-card')).toHaveCount(6);
		await page.goBack();
		await expect(page.locator('h3.tv-row-title')).toHaveCount(3);
	});
});

test.describe('Samsung TV page', () => {
	const at = (page: Page) => page.locator('.focused');
	const press = async (page: Page, ...keys: string[]) => {
		for (const k of keys) await page.keyboard.press(k === 'OK' ? 'Enter' : `Arrow${k}`);
	};

	test.beforeEach(async ({ page }) => {
		await mock(page);
		await page.route('**/embed/**', (route) => route.fulfill({ contentType: 'text/html', body: '' }));
		await page.goto('/samsung-tv/index.html');
		await expect(page.locator('.memory-main.focused')).toBeVisible();
	});

	test('shows a version', async ({ page }) => {
		await expect(page.locator('#version')).toHaveText('dev');
	});

	test('by date: the remote goes through the years as before', async ({ page }) => {
		await press(page, 'Left', 'Up');
		await expect(at(page)).toHaveText('By date');
		await press(page, 'OK');
		await expect(page.locator('.year')).toHaveText(['2024', '2022', '2021', '2020']);
		await press(page, 'Right', 'Down');
		await expect(at(page)).toContainText('Video a');
		await press(page, 'Down', 'Down', 'Down', 'Down', 'Down');
		await expect(at(page)).toContainText('Video s');
		await press(page, 'Left');
		await expect(at(page)).toHaveText('2022');
		await press(page, 'Down', 'Right');
		await expect(at(page)).toContainText('Video alone');
	});

	test('by collection: rows, with the place in each kept', async ({ page }) => {
		await expect(page.locator('.year')).toHaveText(['Trips', 'Series', 'Others']);
		await expect(page.locator('.row-title')).toHaveText(['Trip 120 videos', 'Trip 22 videos', 'The Show6 videos']);

		await press(page, 'Down');
		await expect(at(page)).toContainText('Video a0');
		await press(page, ...Array(25).fill('Right'));
		await expect(at(page)).toContainText('Video a19');
		await expect(at(page)).toBeInViewport({ ratio: 0.95 });
		await press(page, 'Down');
		await expect(at(page)).toContainText('Video b0');
		await press(page, 'Up');
		await expect(at(page)).toContainText('Video a19');
		await press(page, 'Down', 'Down', 'Down', 'Down');
		await expect(at(page)).toContainText('Video alone');
		// Coming back up, the collection's name shows as well.
		await press(page, 'Up', 'Up');
		await expect(at(page)).toContainText('Video b0');
		await expect(page.locator('.row-title').nth(1)).toBeInViewport({ ratio: 1 });
		await press(page, 'Down', 'Down');
		await press(page, 'Up', 'Right', 'Left', 'Left');
		await expect(at(page)).toHaveText('Series');
		await expect(page.locator('.year.current')).toHaveText('Series');
		await press(page, 'Right', 'Right', 'OK');
		await expect(page.locator('#video .title')).toHaveText('Video s1');
		await page.keyboard.press('Escape');
		await expect(at(page)).toContainText('Video s1');

		await page.reload();
		await expect(page.locator('.row-title')).toHaveCount(3);
	});

	test('by collection: search', async ({ page }) => {
		await press(page, 'Left', 'Up', 'Up', 'Up', 'Up', 'OK');
		await page.keyboard.type('the show');
		await page.keyboard.press('Enter');
		await expect(page.locator('.row-title')).toHaveText(['The Show6 videos']);
		await expect(at(page)).toContainText('Video s0');
		await press(page, 'Up');
		await expect(at(page)).toHaveText(/Clear search/);
		await press(page, 'OK');
		await expect(page.locator('.memory-main.focused')).toBeVisible();

		await press(page, 'Left', 'Up', 'Up', 'Up', 'Up', 'OK');
		await page.keyboard.type('nothing like it');
		await page.keyboard.press('Enter');
		await expect(at(page)).toHaveText(/Clear search/);
	});
});
