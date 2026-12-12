import type { Video } from '$lib/types';
import { videoTime, videoYear } from '$lib/dates';

export type YearGroup = { year: number; videos: Video[] };

/** Group videos by the year they are shown under: newest year first, newest video first. */
export function groupByYear(videos: Video[]): YearGroup[] {
	const map = new Map<number, Video[]>();
	for (const video of videos) {
		const year = videoYear(video);
		const list = map.get(year);
		if (list) list.push(video);
		else map.set(year, [video]);
	}
	return Array.from(map.entries())
		.sort(([a], [b]) => b - a)
		.map(([year, list]) => ({
			year,
			videos: [...list].sort((a, b) => videoTime(b) - videoTime(a))
		}));
}
