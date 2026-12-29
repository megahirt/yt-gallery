import type { Video } from '$lib/types';
import { base } from '$app/paths';
import { IS_MAIN_SITE } from '$lib/config';
import { findSiteWith, loadSites, type Site } from '$lib/sites';

const PUBLISHED_VIDEOS_URL = import.meta.env.VITE_PUBLISHED_VIDEOS_URL as string | undefined;

// Lets local development load another data file, e.g. the generated sample
// library (`npm run dev:sample` sets this to `sample/videos.json`).
const VIDEOS_PATH = (import.meta.env.VITE_VIDEOS_PATH as string | undefined) || 'videos.json';

function toVideoKey(videos: Video[]): string {
	return videos.map((v) => `${v.id}:${v.uploadDate}:${v.videoDate ?? ''}`).join('|');
}

function shouldTryPublishedUrl(localUrl: string): boolean {
	if (!PUBLISHED_VIDEOS_URL || typeof window === 'undefined') return false;
	try {
		const published = new URL(PUBLISHED_VIDEOS_URL, window.location.origin).href;
		const local = new URL(localUrl, window.location.origin).href;
		return published !== local;
	} catch {
		return false;
	}
}

// Which site's videos the main site shows: `?site=` in the address, or else the
// last choice in this tab.
const SITE_KEY = 'site';

function savedSite(): string | null {
	const param = new URLSearchParams(location.search).get('site');
	if (param) return param;
	try {
		return sessionStorage.getItem(SITE_KEY);
	} catch {
		return null;
	}
}

function saveSite(id: string | null) {
	try {
		if (id) sessionStorage.setItem(SITE_KEY, id);
		else sessionStorage.removeItem(SITE_KEY);
	} catch {
		// Without sessionStorage the choice lasts until the page is reloaded.
	}
}

function createVideoStore() {
	let videos = $state<Video[]>([]);
	let loading = $state(true);
	let error = $state('');
	let lazyRefreshStarted = false;
	let sites = $state<Site[]>([]);
	// Only set on the main site, when it shows another site than the default.
	let chosen = $state<Site | null>(null);
	let request = 0;

	/** Main site only: show this site's videos instead of the current ones. */
	async function showSite(site: Site) {
		const mine = ++request;
		chosen = site.id === sites[0]?.id ? null : site;
		saveSite(chosen?.id ?? null);
		loading = true;
		error = '';
		try {
			const res = await fetch(`${chosen?.path ?? base}/videos.json`, { cache: 'no-store' });
			if (!res.ok) throw new Error(`Failed to fetch videos: ${res.status}`);
			const loaded = (await res.json()) as Video[];
			if (mine === request) videos = loaded;
		} catch (e) {
			if (mine !== request) return;
			videos = [];
			error = e instanceof Error ? e.message : 'Failed to load videos';
		} finally {
			if (mine === request) loading = false;
		}
	}

	/**
	 * For a link to a video or collection the shown site doesn't have: on the
	 * main site, switch to a site that has it. False when there is none.
	 */
	async function showSiteWith(matches: (video: Video) => boolean): Promise<boolean> {
		if (!IS_MAIN_SITE) return false;
		if (!sites.length) sites = await loadSites();
		const shown = chosen?.id ?? sites[0]?.id;
		const site = await findSiteWith(matches, sites.filter((s) => s.id !== shown));
		if (site) await showSite(site);
		return site !== null;
	}

	/** Gets the shown site's list again, just published → how many videos are new. */
	async function refresh(): Promise<number> {
		const mine = request;
		// The changing address gets past copies kept along the way.
		const res = await fetch(`${chosen?.path ?? base}/${chosen ? 'videos.json' : VIDEOS_PATH}?t=${Date.now()}`, { cache: 'no-store' });
		if (!res.ok) throw new Error('The videos are reloaded. Reload the page to see them.');
		const loaded = (await res.json()) as Video[];
		// Another site was chosen meanwhile, and that got its new list itself.
		if (mine !== request) return 0;
		const known = new Set(videos.map((v) => v.id));
		videos = loaded;
		return loaded.filter((v) => !known.has(v.id)).length;
	}

	async function loadPublishedLazy(existing: Video[]) {
		if (!PUBLISHED_VIDEOS_URL) return;
		try {
			const res = await fetch(PUBLISHED_VIDEOS_URL, { cache: 'no-store' });
			if (!res.ok) return;
			const publishedVideos = (await res.json()) as Video[];
			if (toVideoKey(publishedVideos) !== toVideoKey(existing)) {
				videos = publishedVideos;
			}
		} catch {
			// Keep existing videos on lazy refresh failures.
		}
	}

	async function load() {
		if (!loading && videos.length > 0) return;
		if (IS_MAIN_SITE) {
			const wanted = savedSite();
			const listed = loadSites().then((list) => (sites = list));
			// Usually the default site is shown, which needs no list first.
			const site = wanted ? (await listed).find((s) => s.id === wanted) : undefined;
			if (site) return showSite(site);
		}
		const localUrl = `${base}/${VIDEOS_PATH}`;
		try {
			const res = await fetch(localUrl, { cache: 'no-store' });
			if (!res.ok) throw new Error(`Failed to fetch videos: ${res.status}`);
			videos = await res.json();
			if (!lazyRefreshStarted && shouldTryPublishedUrl(localUrl)) {
				lazyRefreshStarted = true;
				void loadPublishedLazy(videos);
			}
		} catch (e) {
			if (PUBLISHED_VIDEOS_URL && !lazyRefreshStarted) {
				lazyRefreshStarted = true;
				try {
					const res = await fetch(PUBLISHED_VIDEOS_URL, { cache: 'no-store' });
					if (!res.ok) throw new Error(`Failed to fetch videos: ${res.status}`);
					videos = await res.json();
					error = '';
				} catch (publishedErr) {
					error =
						publishedErr instanceof Error
							? publishedErr.message
							: e instanceof Error
								? e.message
								: 'Failed to load videos';
				}
			} else {
				error = e instanceof Error ? e.message : 'Failed to load videos';
			}
		} finally {
			loading = false;
		}
	}

	return {
		get videos() {
			return videos;
		},
		get loading() {
			return loading;
		},
		get error() {
			return error;
		},
		/** The sites the main site can show; [] on a self-contained site. */
		get sites() {
			return sites;
		},
		/** The site shown when it isn't the default one (main site only). */
		get chosenSite() {
			return chosen;
		},
		showSite,
		showSiteWith,
		refresh,
		load
	};
}

export const videoStore = createVideoStore();
