import { test, expect, type Page } from '@playwright/test';
import { sharePage } from '../scripts/share-pages.mjs';
import { sampleVideos } from './fixtures/sample-videos.js';

const TV = { screenId: 's1', name: 'Living room' };
const TWO = [TV, { screenId: 's2', name: 'Basement' }];
type Answer = { status?: number; body: object };

const PAGES = { 'gallery page': '/video/birthdayVid2', 'share page': '/v/birthdayVid2' };
let path = '';

/** Shows the made-up videos on both pages. */
async function mockPages(page: Page) {
	await page.route('**/videos.json', (route) => route.fulfill({ json: sampleVideos }));
	await page.route('**/v/*', (route) => route.fulfill({ contentType: 'text/html', body: sharePage(sampleVideos[1]) }));
}

/** Opens a video page. `answers` are the server's, in turn; returns what it was sent. */
async function open(page: Page, answers: Answer[], linked: object | null = null) {
	const sent: object[] = [];
	await mockPages(page);
	await page.route('**/play-on-tv.php', async (route) => {
		if (route.request().method() === 'POST') sent.push(route.request().postDataJSON());
		const { status = 200, body } = answers.shift()!;
		await route.fulfill({ status, json: body, headers: { 'Access-Control-Allow-Origin': '*' } });
	});
	if (linked) await page.addInitScript((tv) => localStorage.setItem('linkedTv', JSON.stringify(tv)), linked);
	await page.goto(path);
	await page.getByRole('button', { name: 'Play on TV' }).click();
	return sent;
}
const saved = (page: Page) => page.evaluate(() => localStorage.getItem('linkedTv'));

for (const [name, address] of Object.entries(PAGES)) test.describe(`Play on TV, ${name}`, () => {
	test.beforeEach(() => {
		path = address;
	});

	test('links a TV with its code, plays, and remembers the TV', async ({ page }) => {
		const sent = await open(page, [{ body: TV }, { body: { name: TV.name } }, { body: { name: TV.name } }]);
		const dialog = page.getByRole('dialog', { name: 'Play on TV' });
		await expect(dialog.getByText('Link with TV code')).toBeVisible();
		await expect(dialog.getByLabel('TV code')).toBeFocused();
		await page.keyboard.type('123 456 789 012');
		await page.keyboard.press('Enter');
		await expect(dialog.getByText('Playing on Living room')).toBeVisible();
		await dialog.getByRole('button', { name: 'Done' }).click();
		await expect(dialog).toBeHidden();

		await page.getByRole('button', { name: 'Play on TV' }).click();
		await expect(dialog.getByText('Playing on Living room')).toBeVisible();
		const play = { action: 'play', screenId: 's1', videoId: 'birthdayVid2' };
		expect(sent).toEqual([{ action: 'pair', code: '123 456 789 012' }, play, play]);
	});

	test('a wrong code is explained and can be corrected', async ({ page }) => {
		await open(page, [{ status: 400, body: { code: 'bad-code', message: 'YouTube does not know this code.' } }]);
		await page.getByLabel('TV code').fill('111111111111');
		await page.keyboard.press('Enter');
		await expect(page.getByText('YouTube does not know this code.')).toBeVisible();
		await expect(page.getByLabel('TV code')).toHaveValue('111111111111');
		expect(await saved(page)).toBeNull();
	});

	test('when the TV is off it can be tried again', async ({ page }) => {
		await open(page, [{ status: 400, body: { code: 'tv-off', message: 'Turn it on and open the YouTube app.' } }, { body: { name: TV.name } }], TV);
		await expect(page.getByText('Turn it on and open the YouTube app.')).toBeVisible();
		await page.getByRole('button', { name: 'Try again' }).click();
		await expect(page.getByText('Playing on Living room')).toBeVisible();
	});

	test('a TV that is no longer linked asks for a new code', async ({ page }) => {
		await open(page, [{ status: 400, body: { code: 'unlinked', message: 'This TV is no longer linked.' } }], TV);
		await expect(page.getByText('This TV is no longer linked.')).toBeVisible();
		await expect(page.getByLabel('TV code')).toBeVisible();
		expect(await saved(page)).toBeNull();
	});

	test('another TV can be used', async ({ page }) => {
		await open(page, [{ body: { name: TV.name } }], TV);
		await page.getByRole('button', { name: 'Use another TV' }).click();
		await page.getByRole('button', { name: 'Add a TV' }).click();
		await expect(page.getByLabel('TV code')).toBeVisible();
	});

	test('a second TV is added with a name, next to one remembered by an older version', async ({ page }) => {
		const sent = await open(page, [{ body: { name: 'TV' } }, { body: { screenId: 's2', name: 'TV' } }, { body: { name: 'TV' } }], TV);
		await page.getByRole('button', { name: 'Use another TV' }).click();
		await page.getByRole('button', { name: 'Add a TV' }).click();
		await page.getByLabel('TV code').fill('123456789012');
		await page.getByLabel('Name for this TV').fill('Basement');
		await page.keyboard.press('Enter');
		await expect(page.getByText('Playing on Basement')).toBeVisible();
		expect(sent.at(-1)).toMatchObject({ action: 'play', screenId: 's2' });
		expect(JSON.parse((await saved(page))!)).toEqual([TV, { screenId: 's2', name: 'Basement' }]);
	});

	test('with several TVs it asks which one', async ({ page }) => {
		const sent = await open(page, [{ body: { name: 'TV' } }], TWO);
		await expect(page.getByRole('button', { name: 'Living room' })).toBeFocused();
		expect(sent).toEqual([]);
		await page.getByRole('button', { name: 'Basement' }).click();
		await expect(page.getByText('Playing on Basement')).toBeVisible();
		expect(sent).toEqual([{ action: 'play', screenId: 's2', videoId: 'birthdayVid2' }]);
	});

	test('TVs can be renamed and removed', async ({ page }) => {
		await open(page, [], TWO);
		const dialog = page.getByRole('dialog', { name: 'Play on TV' });
		await dialog.getByRole('button', { name: 'Edit' }).click();
		await dialog.getByLabel('Name of Basement').fill('Den');
		await dialog.getByRole('button', { name: 'Back' }).click();
		await expect(dialog.getByRole('button', { name: 'Den' })).toBeVisible();
		await dialog.getByRole('button', { name: 'Edit' }).click();
		await dialog.getByRole('button', { name: 'Remove Living room' }).click();
		expect(JSON.parse((await saved(page))!)).toEqual([{ screenId: 's2', name: 'Den' }]);
		await dialog.getByRole('button', { name: 'Remove Den' }).click();
		await expect(dialog.getByLabel('TV code')).toBeVisible();
		expect(await saved(page)).toBeNull();
	});

	test('only the TV that is no longer linked is forgotten', async ({ page }) => {
		await open(page, [{ status: 400, body: { code: 'unlinked', message: 'This TV is no longer linked.' } }], TWO);
		await page.getByRole('button', { name: 'Basement' }).click();
		await expect(page.getByText('This TV is no longer linked.')).toBeVisible();
		await expect(page.getByLabel('Name for this TV')).toHaveValue('Basement');
		expect(JSON.parse((await saved(page))!)).toEqual([TV]);
	});

	test('says so when the server can’t be reached', async ({ page }) => {
		await mockPages(page);
		await page.route('**/play-on-tv.php', (route) => route.abort());
		await page.addInitScript((tv) => localStorage.setItem('linkedTv', JSON.stringify(tv)), TV);
		await page.goto(path);
		await page.getByRole('button', { name: 'Play on TV' }).click();
		await expect(page.getByText('Could not send it to the TV.')).toBeVisible();
	});
});
