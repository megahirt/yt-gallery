// Playing a video on a TV, in its YouTube app or in the gallery's own TV app
// (server/play-on-tv.php passes it on). Each TV is linked once with the code it shows; this browser
// remembers them, for every site of the gallery, and nothing else does.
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

/** The TVs this browser remembers, in the order they were linked. */
export function linkedTvs(): LinkedTv[] {
	try {
		// Until v1.24 this was a single TV, not a list.
		const saved = JSON.parse(localStorage.getItem(KEY) ?? '[]');
		return [saved].flat().filter((tv) => tv?.screenId);
	} catch {
		return [];
	}
}

export function rememberTvs(tvs: LinkedTv[]) {
	try {
		if (tvs.length) localStorage.setItem(KEY, JSON.stringify(tvs));
		else localStorage.removeItem(KEY);
	} catch {
		// Without localStorage the TVs have to be linked again each time.
	}
}

async function call<T>(request: Record<string, string | number>): Promise<T> {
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

/** Link a TV with the code from the gallery's app on it (Phone) or its YouTube app (Settings → Link with TV code). */
export const pairTv = (code: string) => call<LinkedTv>({ action: 'pair', code });

/** Tells this phone from others at a TV with the gallery's own app. */
function phoneId(): string {
	try {
		let id = localStorage.getItem('phoneId');
		if (!id) {
			id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
			localStorage.setItem('phoneId', id);
		}
		return id;
	} catch {
		return '';
	}
}

/** Play a video on a linked TV → the TV's name. */
export const playOnTv = (screenId: string, videoId: string) =>
	call<{ name: string }>({ action: 'play', screenId, videoId, ...(isOwnApp(screenId) && { phone: phoneId() }) });

/** Whether it is a TV with the gallery's own app. Only those can be controlled from here. */
export const hasOwnApp = (tv: LinkedTv) => isOwnApp(tv.screenId);
const isOwnApp = (screenId: string) => screenId.startsWith('hirt-');

/** What such a TV is playing, as it last said, `age` seconds ago. */
export type TvStatus = {
	on: boolean;
	age: number;
	state: {
		videoId: string;
		title: string;
		is: 'loading' | 'playing' | 'paused' | 'ended';
		time: number;
		duration: number;
		queued: number;
	} | null;
};
export const tvStatus = (screenId: string) => call<TvStatus>({ action: 'tv-status', screenId, phone: phoneId() });
/** The TV shows that a phone is connected. Playing connects too. */
export const connectTv = (screenId: string, connect: boolean) =>
	call<object>({ action: connect ? 'tv-connect' : 'tv-disconnect', screenId, phone: phoneId() });

export type TvCommand =
	| { do: 'pause' | 'resume' | 'next' }
	| { do: 'skip'; by: number }
	| { do: 'seek'; to: number }
	| { do: 'queue'; videoId: string };
export const controlTv = (screenId: string, command: TvCommand) =>
	call<object>({ action: 'tv-control', screenId, ...command });
