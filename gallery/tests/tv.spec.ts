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

	test('OK on a card opens the TV video page', async ({ page }) => {
		const card = page.locator('.tv-card').first();
		const id = await card.getAttribute('data-id');
		await card.focus();
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(new RegExp(`/video/${id}$`));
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
