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
		await expect(page.getByRole('button', { name: 'Search by voice' })).toHaveCount(0);
	});

	test('voice button calls the app', async ({ page }) => {
		await page.addInitScript(() => {
			window.__calls = 0;
			window.HirtTV = { voiceSearch: () => window.__calls!++ };
		});
		await openHome(page);
		await page.getByRole('button', { name: 'Search by voice' }).click();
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
