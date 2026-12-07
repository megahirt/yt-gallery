import type { Video } from '$lib/types';

const FILLER = new Set(['a', 'an', 'the', 'at', 'in', 'on', 'of', 'and', 'to', 'for', 'with', 'from', 'my', 'our']);

/** Split a spoken phrase into lowercase search words, dropping filler words. */
export function voiceWords(phrase: string): string[] {
	const words = phrase
		.toLowerCase()
		.replace(/[’‘]/g, "'")
		.replace(/[^\p{L}\p{N}']+/gu, ' ')
		.split(/\s+/)
		.map((w) => w.replace(/^'+|'+$/g, ''))
		.filter(Boolean)
		.filter((w) => !FILLER.has(w));
	return words.length ? words : [phrase.trim().toLowerCase()];
}

/** True when every word appears in the video's title, description, tags or collection names. */
export function matchesVoice(video: Video, words: string[]): boolean {
	const fields = [
		video.title,
		video.description,
		...video.tags,
		...video.playlists.map((p) => p.title)
	].map((f) => f.toLowerCase().replace(/[’‘]/g, "'"));
	return words.every((w) => fields.some((f) => f.includes(w)));
}
