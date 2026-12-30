import { test, expect, type Page } from '@playwright/test';
import { sampleVideos } from './fixtures/sample-videos.js';

async function open(page: Page, path = '/', videos: ReadonlyArray<object> = sampleVideos) {
	await page.route('**/videos.json', (route) => route.fulfill({ json: videos }));
	await page.goto(path);
}
const byDate = (page: Page) => page.getByRole('button', { name: 'By date' });
const byCollection = (page: Page) => page.getByRole('button', { name: 'By collection' });
const row = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

test('opens with a row per collection and switches to by date and back', async ({ page }) => {
	await open(page);
	await expect(byCollection(page)).toHaveAttribute('aria-pressed', 'true');
	await expect(row(page, 'Birthdays')).toBeVisible();
	await expect(row(page, 'Vacations').getByText('Family Vacation 2023')).toBeVisible();

	await byDate(page).click();
	await expect(row(page, 'Birthdays')).toHaveCount(0);
	await expect(page.locator('.grid [role="button"]')).toHaveCount(sampleVideos.length);
	await expect(page).toHaveURL(/view=date/);

	await byCollection(page).click();
	await expect(row(page, 'Birthdays')).toBeVisible();
	await expect(page).not.toHaveURL(/view=/);
});

test('remembers the choice, but a link can ask for a view', async ({ page }) => {
	await open(page);
	await byDate(page).click();
	await page.goto('/');
	await expect(byDate(page)).toHaveAttribute('aria-pressed', 'true');
	await expect(row(page, 'Birthdays')).toHaveCount(0);
	await page.goto('/?view=collection');
	await expect(row(page, 'Birthdays')).toBeVisible();
});

test('See all opens the collection, and Back returns to the rows', async ({ page }) => {
	await open(page, '/?view=collection');
	await page.getByRole('button', { name: 'See all of Birthdays' }).click();
	await expect(page).toHaveURL(/collection=Birthdays/);
	await expect(page.getByRole('button', { name: '← All collections' })).toBeVisible();
	await expect(row(page, 'Vacations')).toHaveCount(0);

	await page.goBack();
	await expect(row(page, 'Vacations')).toBeVisible();
	await expect(byCollection(page)).toHaveAttribute('aria-pressed', 'true');

	await page.goForward();
	await expect(row(page, 'Vacations')).toHaveCount(0);
	await page.getByRole('button', { name: '← All collections' }).click();
	await expect(row(page, 'Vacations')).toBeVisible();
});

test('Back from a video returns to the same place in the rows', async ({ page }) => {
	const many = Array.from({ length: 30 }, (_, i) => ({
		...sampleVideos[0],
		id: `many${i}`,
		title: `Video ${i}`,
		playlists: [{ id: `p${i % 10}`, title: `Collection ${i % 10}` }]
	}));
	await open(page, '/?view=collection', many);
	const last = row(page, 'Collection 9').getByRole('button', { name: /Video 9/ });
	await last.scrollIntoViewIfNeeded();
	const top = () => page.locator('.main-content').evaluate((e) => e.scrollTop);
	const before = await top();
	expect(before).toBeGreaterThan(300);
	await last.click();
	await expect(page).toHaveURL(/\/video\/many9/);
	await page.goBack();
	await expect(row(page, 'Collection 9')).toBeVisible();
	// The rows grow a little once the web font is there, so not to the pixel.
	await expect.poll(async () => Math.abs((await top()) - before)).toBeLessThan(60);
	await expect(last).toBeInViewport();
});

test('a long collection shows 12 videos and how many more there are', async ({ page }) => {
	const many = Array.from({ length: 15 }, (_, i) => ({
		...sampleVideos[0],
		id: `many${i}`,
		title: `Video ${i}`,
		playlists: [{ id: 'long', title: 'Long' }]
	}));
	await open(page, '/?view=collection', many);
	await expect(row(page, 'Long').locator('[role="button"]')).toHaveCount(12);
	await row(page, 'Long').getByRole('button', { name: '3 more' }).click();
	await expect(page.locator('.grid [role="button"]')).toHaveCount(15);
});

test('videos in no collection come last, under their own heading', async ({ page }) => {
	const videos = sampleVideos.map((v, i) => (i === 0 ? { ...v, playlists: [] } : v));
	await open(page, '/?view=collection', videos);
	await expect(page.getByRole('heading', { level: 2 }).last()).toHaveText('Not in a collection');
	// This one and "Christmas Morning", which has none in the sample either.
	await expect(page.locator('.grid [role="button"]')).toHaveCount(2);
});

test('searching keeps only the matching rows and videos', async ({ page }) => {
	await open(page, '/?view=collection');
	const search = page.getByPlaceholder('Search videos...');
	await search.fill('Family Vacation 2023');
	await expect(row(page, 'Vacations').locator('[role="button"]')).toHaveCount(1);
	await expect(row(page, 'Birthdays')).toHaveCount(0);
	await search.fill('nothing like this');
	await expect(page.getByText('No videos found.')).toBeVisible();
});
