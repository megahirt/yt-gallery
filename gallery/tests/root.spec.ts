import { test, expect, type Page } from '@playwright/test';
import { frontPage, notFoundPage } from '../scripts/root-pages.mjs';

/** The domain as GitHub Pages serves it: one site at /quiet-example, the rest is 404.html. */
async function serveDomain(page: Page) {
	await page.route('http://localhost:5173/**', (route) => {
		const { pathname } = new URL(route.request().url());
		const html = (body: string, status = 200) => route.fulfill({ status, contentType: 'text/html', body });
		if (pathname === '/') return html(frontPage());
		if (pathname === '/quiet-example/app-shell.html') return html('<title>The site</title>');
		if (pathname === '/v/someVideo') return html('<title>One video</title>');
		return html(notFoundPage(), 404);
	});
}

test.describe('Root of the domain', () => {
	test('the front page has a picture and no links', async ({ page }) => {
		await serveDomain(page);
		await page.goto('/');
		await expect(page).toHaveTitle('Hirt Videos');
		await expect(page.locator('img')).toHaveCount(1);
		await expect(page.locator('a, script')).toHaveCount(0);
	});

	test('neither page names a site', () => {
		for (const html of [frontPage(), notFoundPage()]) {
			expect(html).not.toMatch(/\/(hirt|barton|cousins|work|family)|sites\.json|videos\.json|MegaHirt/);
		}
	});

	for (const [from, to, title] of [
		['/quiet-example/video/x', '/quiet-example/video/x', 'The site'],
		['/collections', '/', 'Hirt Videos'],
		['/video/someVideo', '/v/someVideo', 'One video'],
		['/v/someVideo/', '/v/someVideo', 'One video'],
		['/v/gone', '/v/gone', 'Video not available'],
	]) {
		test(`${from} opens "${title}"`, async ({ page }) => {
			await serveDomain(page);
			await page.goto(from);
			await expect(page).toHaveTitle(title);
			await expect(page).toHaveURL(to);
		});
	}
});
