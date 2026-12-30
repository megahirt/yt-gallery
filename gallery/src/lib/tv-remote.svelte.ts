// The TV's half of "Play on TV": while the gallery is open on a TV, a phone that
// was linked with a code can play videos here (server/play-on-tv.php passes the
// commands on). The TV keeps one question open with the server, which answers
// when a phone wants something. A TV that was never linked asks nothing.
// static/samsung-tv/app.js has the same in plain JavaScript: repeat changes there.
import { TV_API } from '$lib/config';

/** What TvVideo lets a phone do with the video that is on. */
export type TvPlayer = {
	play: () => void;
	pause: () => void;
	skip: (seconds: number) => void;
	seek: (time: number) => void;
	restart: () => void;
};
export type TvState = {
	videoId: string;
	title: string;
	is: 'loading' | 'playing' | 'paused' | 'ended';
	time: number;
	duration: number;
};
type Command = { id: string; do: string; videoId?: string; by?: number; to?: number };

const KEY = 'tvKey';
const CODE_LASTS_MS = 9 * 60_000;
const RETRY_MS = 5000;
const MAX_RETRY_MS = 60_000;

let openVideo: ((id: string) => void) | null = null;
let player: TvPlayer | null = null;
let state: TvState | null = null;
let queue: string[] = [];
let asking: AbortController | null = null;

/** For the window that shows the code (TvPhone.svelte). */
export const phoneLink = $state({
	code: '',
	error: '',
	linked: false,
	/** A phone plays its videos here now (TvConnected.svelte). */
	connected: false
});

/** This TV's secret, which the phones linked to it know. */
function tvKey(create = false): string | null {
	try {
		let key = localStorage.getItem(KEY);
		if (!key && create) {
			key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
			localStorage.setItem(KEY, key);
		}
		return key;
	} catch {
		return null;
	}
}

async function call<T>(request: object, signal?: AbortSignal): Promise<T> {
	const res = await fetch(TV_API, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ ...request, tv: tvKey() }),
		signal
	});
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return res.json();
}

const sleep = (ms: number, signal: AbortSignal) =>
	new Promise<void>((resolve) => {
		const timer = setTimeout(resolve, ms);
		signal.addEventListener('abort', () => (clearTimeout(timer), resolve()));
	});

/** Keep asking for commands, as long as the gallery is on the screen. */
async function listen() {
	if (asking || !openVideo || document.hidden || !tvKey()) return;
	const mine = (asking = new AbortController());
	const { signal } = mine;
	// Told to the server with the next question. A command can come twice if
	// that question got lost, so the last ones are remembered.
	let got: string[] = [];
	const done: string[] = [];
	let retry = RETRY_MS;
	sendState();
	while (!signal.aborted) {
		try {
			const { commands, connected } = await call<{ commands: Command[]; connected?: boolean }>(
				{ action: 'tv-wait', got, connected: phoneLink.connected },
				signal
			);
			phoneLink.connected = !!connected;
			got = commands.map((c) => c.id);
			for (const command of commands) {
				if (done.includes(command.id)) continue;
				done.push(command.id);
				if (done.length > 50) done.shift();
				obey(command);
			}
			retry = RETRY_MS;
		} catch {
			await sleep(retry, signal);
			retry = Math.min(retry * 2, MAX_RETRY_MS);
		}
	}
	if (asking === mine) asking = null;
}

function hush() {
	asking?.abort();
	asking = null;
}

function obey(command: Command) {
	const { videoId } = command;
	if (command.do === 'linked') phoneLink.linked = true;
	else if (command.do === 'play' && videoId) show(videoId);
	else if (command.do === 'queue' && videoId) {
		if (state && state.is !== 'ended') queue.push(videoId);
		else show(videoId);
		sendState();
	} else if (command.do === 'next') playNext();
	else if (command.do === 'pause') player?.pause();
	else if (command.do === 'resume') player?.play();
	else if (command.do === 'skip') player?.skip(command.by ?? 0);
	else if (command.do === 'seek') player?.seek(command.to ?? 0);
}

function show(id: string) {
	if (state?.videoId === id && player) player.restart();
	else openVideo?.(id);
}

function playNext() {
	const next = queue.shift();
	if (next) show(next);
}

// Only the newest state matters, so one that comes while another is on its
// way waits for it, and replaces any that was waiting.
let sending = false;
let again = false;
async function sendState() {
	if (!asking) return;
	if (sending) {
		again = true;
		return;
	}
	sending = true;
	try {
		await call({ action: 'tv-state', state: state && { ...state, queued: queue.length } });
	} catch {
		// The next one will do.
	}
	sending = false;
	if (again) {
		again = false;
		sendState();
	}
}

/** The TV video page says what is on whenever that changes; null when it is left. */
export function reportState(next: TvState | null, controls: TvPlayer | null = null) {
	state = next;
	player = controls;
	if (next?.is === 'ended' && queue.length) playNext();
	else sendState();
}

/** Someone went back to the list on the TV, so what was to come next is off. */
export function clearQueue() {
	queue = [];
}

/** Get a code to show on the TV, and a new one before it runs out. Returns a stop function. */
export function showCode(): () => void {
	phoneLink.code = phoneLink.error = '';
	phoneLink.linked = false;
	let stopped = false;
	const get = async () => {
		if (!tvKey(true)) {
			phoneLink.error = 'This TV can’t remember a phone.';
			return;
		}
		try {
			const { code } = await call<{ code: string }>({ action: 'tv-code' });
			if (stopped) return;
			phoneLink.code = code;
			phoneLink.error = '';
			listen();
		} catch {
			if (!stopped) phoneLink.error = 'Could not get a code. Check the internet connection and try again.';
		}
	};
	get();
	const timer = setInterval(get, CODE_LASTS_MS);
	return () => {
		stopped = true;
		clearInterval(timer);
	};
}

/** Take commands from linked phones. `open` shows a video. Returns a stop function. */
export function startTvRemote(open: (id: string) => void): () => void {
	openVideo = open;
	const onVisibility = () => (document.hidden ? hush() : listen());
	document.addEventListener('visibilitychange', onVisibility);
	listen();
	return () => {
		document.removeEventListener('visibilitychange', onVisibility);
		hush();
		openVideo = null;
	};
}
