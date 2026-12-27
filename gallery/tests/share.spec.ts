import { test, expect, type Page } from '@playwright/test';
import { sharePage, videosOnce } from '../scripts/share-pages.mjs';
import { TV_API } from '../src/lib/tv-api.js';
import { FAKE_YT } from './fixtures/fake-youtube.js';
import { sampleVideos } from './fixtures/sample-videos.js';

const video = {
	...sampleVideos[1],
	title: 'Grandma\'s "Big" <b>Party</b>',
	description: 'First line\n<script>window.injected = true</script>',
	videoDate: '2009-01-01T00:00:00Z',
	date_precision: 'year',
	duration: '2:03'
};

async function open(page: Page, shown: object = video) {
	const requests: string[] = [];
	page.on('request', (r) => requests.push(r.url()));
	await page.route('**/v/*', (route) => route.fulfill({ contentType: 'text/html', body: sharePage(shown) }));
	await page.route('https://www.youtube-nocookie.com/**', (route) =>
		route.fulfill({ contentType: 'text/html', body: FAKE_YT })
	);
	await page.goto('/v/birthdayVid2');
	return requests;
}

test.describe('Share page (/v/<id>)', () => {
	test('shows the title, date, collections and description as plain text', async ({ page }) => {
		await open(page);
		await expect(page).toHaveTitle(video.title);
		await expect(page.getByRole('heading', { name: video.title })).toBeVisible();
		await expect(page.getByText('Filmed 2009 · 2:03')).toBeVisible();
		await expect(page.getByText('From: Birthdays, Vacations')).toBeVisible();
		await expect(page.getByText('First line')).toBeVisible();
		expect(await page.evaluate(() => 'injected' in window)).toBe(false);
	});

	test('has no links and neither names nor loads anything else of the gallery', async ({ page }) => {
		const requests = await open(page);
		await expect(page.locator('a')).toHaveCount(0);
		await expect(page.locator('nav, aside')).toHaveCount(0);
		// The one other address on the page: where Play on TV sends its requests.
		const html = sharePage(video).replace(TV_API, '');
		for (const text of ['MegaHirt', 'videos.json', 'sites.json', 'manifest', '/hirt', '/barton', '/cousins', '/work', '?collection=', '/video/']) {
			expect(html).not.toContain(text);
		}
		const own = requests.filter((url) => url.startsWith('http://localhost:5173')).map((url) => new URL(url).pathname);
		expect(own.filter((path) => !['/v/birthdayVid2', '/favicon.png'].includes(path))).toEqual([]);
	});

	test('has the title and picture for link previews', async ({ page }) => {
		await open(page);
		await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', video.title);
		await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', video.thumbnails.high.url);
	});

	test('plays in place and goes back to the picture at the end', async ({ page }) => {
		await open(page);
		const play = page.locator('.player').getByRole('button', { name: /^Play/ });
		await play.click();
		await expect(play).toBeHidden();
		const frame = page.frames().find((f) => f.url().includes('/embed/birthdayVid2')) ?? (await page.waitForEvent('framenavigated'));
		await frame.waitForFunction(() => 'setState' in window);
		await frame.evaluate(() => (window as any).setState(1));
		await expect(page.locator('iframe')).toHaveCount(1);
		await frame.evaluate(() => (window as any).setState(0));
		await expect(page.locator('iframe')).toHaveCount(0);
		await expect(play).toBeVisible();
	});

	test('an address without a video does not open the gallery', async ({ page }) => {
		await page.goto('/v/noSuchVideo');
		await expect(page.getByText('This video isn’t available')).toBeVisible();
		await expect(page.locator('a')).toHaveCount(0);
	});

	test('a video on several sites uses the copy of its home site', () => {
		const home = { id: 'a', site: 'family', playlists: ['all'] };
		const pick = { id: 'a', site: 'family', playlists: [] };
		expect(videosOnce([{ id: 'hirt', videos: [pick] }, { id: 'family', videos: [home] }])).toEqual([home]);
		expect(videosOnce([{ id: 'family', videos: [home] }, { id: 'hirt', videos: [pick] }])).toEqual([home]);
	});
});
