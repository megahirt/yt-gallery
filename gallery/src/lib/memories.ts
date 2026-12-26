import type { Video } from '$lib/types';
import { formatVideoDate, videoYear } from '$lib/dates';

export type Memory = { video: Video; eyebrow: string };

function yearsAgoLabel(video: Video, now: Date): string {
	const years = now.getFullYear() - videoYear(video);
	if (years <= 0) return 'Earlier this year';
	return years === 1 ? '1 year ago' : `${years} years ago`;
}

/**
 * Videos to feature as memories: "On this day" matches first, then the rest
 * in a shuffled order.
 */
export function buildMemories(videos: Video[], now = new Date(), random = Math.random): Memory[] {
	const onThisDay: Memory[] = [];
	const others: Memory[] = [];

	for (const video of videos) {
		const filmed = video.videoDate ? new Date(video.videoDate) : null;
		if (
			filmed &&
			(video.date_precision ?? 'day') === 'day' &&
			filmed.getUTCMonth() === now.getMonth() &&
			filmed.getUTCDate() === now.getDate() &&
			filmed.getUTCFullYear() < now.getFullYear()
		) {
			onThisDay.push({ video, eyebrow: `On this day · ${yearsAgoLabel(video, now)}` });
		} else {
			others.push({ video, eyebrow: `Remember this? · ${yearsAgoLabel(video, now)}` });
		}
	}

	for (let i = others.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[others[i], others[j]] = [others[j], others[i]];
	}

	return [...onThisDay, ...others];
}

/** "Date · first collection" line under a memory's title. */
export function memoryMeta(video: Video): string {
	const date = formatVideoDate(video);
	return video.playlists.length > 0 ? `${date} · ${video.playlists[0].title}` : date;
}
