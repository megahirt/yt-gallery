import { test, expect, type Page } from '@playwright/test';
import { sampleVideos } from './fixtures/sample-videos.js';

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
