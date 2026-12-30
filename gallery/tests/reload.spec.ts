import { test, expect, type Page } from '@playwright/test';
import { sampleVideos } from './fixtures/sample-videos.js';

const WORKFLOW = 'https://api.github.com/repos/megahirt/yt-gallery/actions/workflows/deploy.yml';
const button = (page: Page) => page.getByRole('button', { name: 'Reload from YouTube' });

/** A made-up GitHub: the job is waiting, then running, then ends as told. */
async function mock(page: Page, { conclusion = 'success', dispatch = 204, check = 200, key = 'k1' } = {}) {
	const started: unknown[] = [];
	let asked = 0;
	const published = () => started.length > 0 && asked > 2;
	await page.clock.install();
	await page.route(/\/videos\.json/, (route) =>
		route.fulfill({ json: published() ? [...sampleVideos, { ...sampleVideos[0], id: 'brandNew', title: 'Brand new' }] : sampleVideos })
	);
	await page.route(`${WORKFLOW}**`, async (route) => {
		const request = route.request();
		const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
		if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
		expect(request.headers().authorization).toMatch(/^Bearer k\d$/);
		if (request.url().endsWith('/dispatches')) {
			if (dispatch === 204) started.push(request.postDataJSON());
			return route.fulfill({ status: dispatch, headers });
		}
		if (!request.url().includes('/runs')) return route.fulfill({ status: check, headers, json: {} });
		const old = { id: 7, status: 'completed', conclusion: 'success' };
		if (started.length) asked++;
		const run = asked < 2 ? old : asked === 2 ? { id: 8, status: 'in_progress', conclusion: null } : { id: 8, status: 'completed', conclusion };
		return route.fulfill({ headers, json: { workflow_runs: [run] } });
	});
	if (key) await page.addInitScript((k) => localStorage.setItem('githubKey', k), key);
	return started;
}

test.describe('Reload from YouTube', () => {
	test('is not there for anyone without a key', async ({ page }) => {
		await mock(page, { key: '' });
		await page.goto('/');
		await expect(page.locator('.sidebar .version')).toBeVisible();
		await expect(button(page)).toHaveCount(0);
	});

	test('starts the job, waits for it and shows the new video', async ({ page }) => {
		const started = await mock(page);
		await page.goto('/?view=date');
		await button(page).click();
		await expect(button(page)).toBeDisabled();
		await expect(page.getByText('This takes about 2 minutes')).toBeVisible();
		await expect.poll(() => started).toEqual([{ ref: 'main' }]);
		await expect(async () => {
			await page.clock.runFor(5_000);
			await expect(page.getByText('Done: 1 new video.')).toBeVisible({ timeout: 300 });
		}).toPass();
		await expect(page.locator('.grid').getByText('Brand new')).toBeVisible();
		await expect(button(page)).toBeEnabled();
	});

	test('says so when the job fails', async ({ page }) => {
		await mock(page, { conclusion: 'failure' });
		await page.goto('/');
		await button(page).click();
		await expect(async () => {
			await page.clock.runFor(5_000);
			await expect(page.getByText('The reload failed')).toBeVisible({ timeout: 300 });
		}).toPass();
		await expect(page.locator('.grid').getByText('Brand new')).toHaveCount(0);
	});

	test('explains a key without the right permission', async ({ page }) => {
		await mock(page, { dispatch: 403 });
		await page.goto('/');
		await button(page).click();
		await expect(page.getByText('It needs Actions: Read and write')).toBeVisible();
		await expect(button(page)).toBeEnabled();
	});

	test('the key is saved and removed on the admin page', async ({ page }) => {
		await mock(page, { key: '' });
		await page.goto('/admin');
		await page.getByLabel('GitHub key').fill(' k2 ');
		await page.getByRole('button', { name: 'Save' }).click();
		await expect(page.getByText('This browser has the key')).toBeVisible();
		await page.goto('/');
		await expect(button(page)).toBeVisible();
		await page.goto('/admin');
		await page.getByRole('button', { name: 'Remove the key' }).click();
		await expect(page.getByLabel('GitHub key')).toBeVisible();
		expect(await page.evaluate(() => localStorage.getItem('githubKey'))).toBeNull();
	});

	test('a wrong key is not saved', async ({ page }) => {
		await mock(page, { key: '', check: 401 });
		await page.goto('/admin');
		await page.getByLabel('GitHub key').fill('k3');
		await page.getByRole('button', { name: 'Save' }).click();
		await expect(page.getByRole('alert')).toContainText('GitHub no longer accepts the key');
		expect(await page.evaluate(() => localStorage.getItem('githubKey'))).toBeNull();
	});
});
