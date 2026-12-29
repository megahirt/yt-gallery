// "Reload from YouTube" (main site only): starts the GitHub job that fetches the
// videos and publishes every site, waits for it, then shows the new list. The
// job runs with a GitHub key that the owner saves on /admin. The key stays in
// that browser, and without one the button isn't shown.
import { videoStore } from './videos.svelte';

const API = 'https://api.github.com/repos/megahirt/yt-gallery/actions/workflows/deploy.yml';
const KEY = 'githubKey';
const EVERY = 5_000;
const LONGEST = 15 * 60_000;

type Run = { id: number; status: string; conclusion: string | null };

/** What to do about an answer that isn't OK. */
function problem(status: number): string {
	if (status === 401) return 'GitHub no longer accepts the key. Save a new one on the Admin page.';
	if (status === 403 || status === 404) return 'The key may not start the job. It needs Actions: Read and write for yt-gallery.';
	return `GitHub gave an error (${status}). Try again in a moment.`;
}

async function github(key: string, path = '', body?: object): Promise<Response> {
	let res: Response;
	try {
		res = await fetch(API + path, {
			method: body ? 'POST' : 'GET',
			headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${key}` },
			body: body && JSON.stringify(body),
			cache: 'no-store',
			signal: AbortSignal.timeout(30_000)
		});
	} catch {
		throw new Error('Could not reach GitHub. Check your internet connection and try again.');
	}
	if (!res.ok) throw new Error(problem(res.status));
	return res;
}

async function latestRun(key: string): Promise<Run | undefined> {
	const res = await github(key, '/runs?event=workflow_dispatch&per_page=1');
	return (await res.json()).workflow_runs[0];
}

function savedKey(): string {
	try {
		return localStorage.getItem(KEY) ?? '';
	} catch {
		return '';
	}
}

function createReloadStore() {
	let key = $state(savedKey());
	let busy = $state(false);
	let message = $state('');
	let failed = $state(false);

	/** Checks the key with GitHub first. Throws an error that can be shown. */
	async function saveKey(next: string) {
		await github(next);
		localStorage.setItem(KEY, next);
		key = next;
		message = '';
	}

	function forgetKey() {
		localStorage.removeItem(KEY);
		key = '';
	}

	async function finished(after: number): Promise<Run> {
		const start = Date.now();
		let misses = 0;
		while (Date.now() - start < LONGEST) {
			await new Promise((done) => setTimeout(done, EVERY));
			try {
				const run = await latestRun(key);
				misses = 0;
				if (run && run.id > after && run.status === 'completed') return run;
			} catch (e) {
				// The connection may drop for a moment, as when a phone sleeps.
				if (++misses >= 5) throw e;
			}
		}
		throw new Error('This is taking longer than usual. Reload the page in a few minutes.');
	}

	async function start() {
		if (busy) return;
		busy = true;
		failed = false;
		message = 'Reloading. This takes about 2 minutes…';
		try {
			const before = (await latestRun(key))?.id ?? 0;
			await github(key, '/dispatches', { ref: 'main' });
			const run = await finished(before);
			if (run.conclusion !== 'success') throw new Error('The reload failed, so the videos are as they were. GitHub emails you the details.');
			const added = await videoStore.refresh();
			message = added ? `Done: ${added} new ${added === 1 ? 'video' : 'videos'}.` : 'Done. No new videos here.';
		} catch (e) {
			failed = true;
			message = (e as Error).message;
		} finally {
			busy = false;
		}
	}

	return {
		get ready() {
			return key !== '';
		},
		get busy() {
			return busy;
		},
		get message() {
			return message;
		},
		get failed() {
			return failed;
		},
		saveKey,
		forgetKey,
		start
	};
}

export const reloadStore = createReloadStore();
