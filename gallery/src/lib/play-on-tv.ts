// Playing a video in the YouTube app on a TV (server/play-on-tv.php does the
// talking to YouTube). A TV is linked once with the code it shows; this browser
// remembers it, for every site of the gallery, and nothing else does.
import { TV_API } from '$lib/config';

export type LinkedTv = { screenId: string; name: string };

/** An error whose message can be shown. `code` is one of those in the PHP file. */
export class TvError extends Error {
	constructor(
		readonly code: string,
		message: string
	) {
		super(message);
	}
}

const KEY = 'linkedTv';

export function linkedTv(): LinkedTv | null {
	try {
		const tv = JSON.parse(localStorage.getItem(KEY) ?? 'null');
		return tv?.screenId ? tv : null;
	} catch {
		return null;
	}
}

export function rememberTv(tv: LinkedTv | null) {
	try {
		if (tv) localStorage.setItem(KEY, JSON.stringify(tv));
		else localStorage.removeItem(KEY);
	} catch {
		// Without localStorage the TV has to be linked again each time.
	}
}

async function call<T>(request: Record<string, string>): Promise<T> {
	let res: Response, answer;
	try {
		res = await fetch(TV_API, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(request),
			signal: AbortSignal.timeout(45_000)
		});
		answer = await res.json();
	} catch {
		throw new TvError('failed', 'Could not send it to the TV. Check your internet connection and try again.');
	}
	if (!res.ok) throw new TvError(answer?.code ?? 'failed', answer?.message ?? 'Something went wrong. Try again.');
	return answer;
}

/** Link a TV with the code from its YouTube app: Settings → Link with TV code. */
export const pairTv = (code: string) => call<LinkedTv>({ action: 'pair', code });

/** Play a video on a linked TV → the TV's name. */
export const playOnTv = (screenId: string, videoId: string) =>
	call<{ name: string }>({ action: 'play', screenId, videoId });
