import type { PlaylistRef, Video } from '$lib/types';
import { videoTime, videoYear } from '$lib/dates';

/** The kinds of catalog collection, in the order they are shown; `short` is for the TV's narrow list. */
export const KINDS: { id: string; label: string; short: string }[] = [
	{ id: 'trip', label: 'Trips & vacations', short: 'Trips' },
	{ id: 'series', label: 'Series & shows', short: 'Series' },
	{ id: 'person', label: 'Growing up', short: 'Growing up' },
	{ id: 'celebration', label: 'Holidays & celebrations', short: 'Holidays' },
	{ id: 'family', label: 'Family & friends', short: 'Family' },
	{ id: 'dvd', label: 'Family DVDs', short: 'DVDs' },
	{ id: 'adventure', label: 'Sports & adventures', short: 'Adventures' },
	{ id: 'faith', label: 'Faith & ministry', short: 'Faith' },
	{ id: 'home', label: 'Home & how-to', short: 'Home' },
	{ id: 'health', label: 'Health journey', short: 'Health' },
	{ id: 'work', label: 'Work & projects', short: 'Work' },
	{ id: 'other', label: 'More collections', short: 'More' },
	// YouTube playlists that no catalog collection replaces.
	{ id: 'playlist', label: 'YouTube playlists', short: 'Playlists' }
];

export function kindLabel(kind: string): string {
	return KINDS.find((k) => k.id === kind)?.label ?? 'More collections';
}

export interface Collection {
	id: string;
	title: string;
	kind: string;
	description: string;
	/** Titles it had before: old links still find it. */
	formerly: string[];
	videos: Video[];
	/** First and last year of its videos. */
	years: [number, number];
	/** The video whose thumbnail stands for the collection. */
	cover: Video;
}

export interface KindGroup {
	kind: string;
	label: string;
	short: string;
	collections: Collection[];
}

/** Every collection and playlist the videos belong to, with its videos in order. */
export function buildCollections(videos: Video[]): Collection[] {
	const refs = new Map<string, PlaylistRef>();
	const members = new Map<string, { video: Video; position: number }[]>();
	for (const video of videos) {
		for (const ref of video.playlists) {
			if (!refs.has(ref.id)) refs.set(ref.id, ref);
			if (!members.has(ref.id)) members.set(ref.id, []);
			members.get(ref.id)!.push({ video, position: ref.position ?? Number.MAX_SAFE_INTEGER });
		}
	}
	const collections: Collection[] = [];
	for (const [id, ref] of refs) {
		const list = members.get(id)!;
		// Catalog collections keep their own order; playlists go oldest first.
		list.sort((a, b) => a.position - b.position || videoTime(a.video) - videoTime(b.video));
		const ordered = list.map((m) => m.video);
		const years = ordered.map(videoYear);
		collections.push({
			id,
			title: ref.title,
			kind: ref.kind ?? 'playlist',
			description: ref.description ?? '',
			formerly: ref.formerly ?? [],
			videos: ordered,
			years: [Math.min(...years), Math.max(...years)],
			cover: ordered[0]
		});
	}
	return collections.sort((a, b) => a.title.localeCompare(b.title));
}

/** Collections grouped by kind, in KINDS order, skipping empty kinds. Trips go newest first. */
export function groupByKind(collections: Collection[]): KindGroup[] {
	return KINDS.map((k) => {
		const list = collections.filter(
			(c) => c.kind === k.id || (k.id === 'other' && !KINDS.some((x) => x.id === c.kind))
		);
		if (k.id === 'trip') list.sort((a, b) => b.years[1] - a.years[1] || b.years[0] - a.years[0]);
		return { kind: k.id, label: k.label, short: k.short, collections: list };
	}).filter((g) => g.collections.length > 0);
}

export function yearRange([first, last]: [number, number]): string {
	return first === last ? String(first) : `${first}–${last}`;
}
