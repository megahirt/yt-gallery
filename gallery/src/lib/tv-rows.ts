import type { Video } from '$lib/types';
import { buildCollections, groupByKind } from '$lib/collections';
import { matchesVoice } from '$lib/voice-search';

/** One collection on the TV home page. `index` counts the rows down the page. */
export type TvRow = { index: number; id: string; title: string; videos: Video[] };
export type TvKind = { kind: string; label: string; short: string; rows: TvRow[] };

/**
 * The TV's "By collection" view: a row per collection, under its kind. With
 * search words, a row keeps the videos that match by themselves or together
 * with the collection's name. `loose` are the videos that are in no row.
 */
export function buildTvRows(videos: Video[], words: string[] = []): { kinds: TvKind[]; loose: Video[] } {
	const placed = new Set<string>();
	const kinds: TvKind[] = [];
	let index = 0;
	for (const group of groupByKind(buildCollections(videos))) {
		const rows: TvRow[] = [];
		for (const c of group.collections) {
			const found = words.length
				? c.videos.filter((v) =>
						matchesVoice({ ...v, playlists: [{ id: c.id, title: c.title }] }, words)
					)
				: c.videos;
			if (!found.length) continue;
			found.forEach((v) => placed.add(v.id));
			rows.push({ index: index++, id: c.id, title: c.title, videos: found });
		}
		if (rows.length) kinds.push({ kind: group.kind, label: group.label, short: group.short, rows });
	}
	const loose = videos.filter(
		(v) => !placed.has(v.id) && (!words.length || matchesVoice(v, words))
	);
	return { kinds, loose };
}

/** How far each row was followed: kept while the app is open, so Back from a video finds it again. */
export const rowPlaces = new Map<string, { at: number; shown: number }>();
