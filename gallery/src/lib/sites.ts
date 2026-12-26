import { base } from '$app/paths';
import type { Video } from '$lib/types';

/** A site as listed in the main site's sites.json (see fetch/make_simple_video_list.py). */
export type Site = { id: string; label: string; path: string; count: number };

/**
 * Every site with videos, the default one first, or [] without a site list
 * (as in local development).
 */
export async function loadSites(): Promise<Site[]> {
	try {
		const res = await fetch(`${base}/sites.json`, { cache: 'no-store' });
		if (!res.ok) return [];
		return ((await res.json()) as Site[]).filter((s) => s.count > 0);
	} catch {
		return [];
	}
}

/** The first of these sites that has a matching video, or null. */
export async function findSiteWith(
	matches: (video: Video) => boolean,
	sites: Site[]
): Promise<Site | null> {
	const found = await Promise.all(
		sites.map(async (site) => {
			try {
				const res = await fetch(`${site.path}/videos.json`, { cache: 'no-store' });
				const videos = res.ok ? ((await res.json()) as Video[]) : [];
				return videos.some(matches);
			} catch {
				return false;
			}
		})
	);
	return sites.find((_, i) => found[i]) ?? null;
}
