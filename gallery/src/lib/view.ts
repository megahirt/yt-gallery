import { SITE_ID } from '$lib/config';

/** How the home page lists the videos: newest first by year, or a row per collection. */
export type View = 'date' | 'collection';

// All sites share one domain, and so one localStorage: each keeps its own choice.
const KEY = `view:${SITE_ID}`;

export function savedView(): View {
	try {
		return localStorage.getItem(KEY) === 'collection' ? 'collection' : 'date';
	} catch {
		return 'date';
	}
}

export function saveView(view: View) {
	try {
		localStorage.setItem(KEY, view);
	} catch {
		// Without localStorage the choice lasts until the page is closed.
	}
}
