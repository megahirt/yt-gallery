// The phone's connection to a TV that has the gallery's own app open. While it
// lasts, every video that is opened here plays on the TV instead (+layout.svelte)
// and a bar at the bottom shows what is on (TvBar.svelte). It survives reloads.
import { connectTv, controlTv, playOnTv, tvStatus, TvError, type LinkedTv, type TvCommand, type TvStatus } from './play-on-tv';

const KEY = 'connectedTv';
/** As in the PHP file. */
const LASTS_MS = 4 * 3600_000;
const REFRESH_MS = 2500;
/** How long the TV gets to show the video it was sent. */
const STARTING_MS = 10_000;

type Brief = { id: string; title: string };

const link = $state({
	tv: null as LinkedTv | null,
	/** Whether the TV answered last time. */
	on: true,
	status: null as TvStatus['state'],
	/** When the TV said so, by this device's clock. */
	statusAt: 0,
	starting: null as (Brief & { until: number }) | null,
	error: '',
	now: Date.now()
});

export const connection = {
	get tv() {
		return link.tv;
	},
	get on() {
		return link.on;
	},
	get error() {
		return link.error;
	},
	/** The video that is on or about to be; null when nothing plays. */
	get video(): Brief | null {
		if (link.starting) return link.starting;
		return isOn(link.status) ? { id: link.status!.videoId, title: link.status!.title } : null;
	},
	get starting() {
		return !!link.starting;
	},
	get paused() {
		return link.status?.is === 'paused';
	},
	get queued() {
		return link.status?.queued ?? 0;
	},
	get duration() {
		return link.starting ? 0 : (link.status?.duration ?? 0);
	},
	get time() {
		const s = link.status;
		if (!s || link.starting) return 0;
		const t = s.time + (s.is === 'playing' ? (link.now - link.statusAt) / 1000 : 0);
		return Math.max(0, s.duration ? Math.min(t, s.duration) : t);
	}
};

const isOn = (state: TvStatus['state']) => !!state && state.is !== 'ended';

function save() {
	try {
		if (link.tv) localStorage.setItem(KEY, JSON.stringify({ ...link.tv, at: Date.now() }));
		else localStorage.removeItem(KEY);
	} catch {
		// Then it lasts until the page is closed.
	}
}

function take(status: TvStatus) {
	link.on = status.on;
	link.status = status.state;
	link.now = Date.now();
	link.statusAt = link.now - status.age * 1000;
	if (link.starting && (status.state?.videoId === link.starting.id || link.now > link.starting.until)) link.starting = null;
	if (status.on) save();
}

// ---------- Asking what is on, while the page is on the screen ----------
let asking = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let tick: ReturnType<typeof setInterval> | undefined;

/** `first`: after opening or coming back to the page, when the TV may have been off for long. */
function watch(first = false, wait = 0) {
	const mine = ++asking;
	clearTimeout(timer);
	clearInterval(tick);
	if (!link.tv || document.hidden) return;
	tick = setInterval(() => (link.now = Date.now()), 500);
	const ask = async () => {
		const tv = link.tv;
		if (!tv) return;
		try {
			const status = await tvStatus(tv.screenId);
			if (mine !== asking) return;
			if (first && !status.on) return drop();
			first = false;
			take(status);
		} catch {
			// Shown as it was until the next answer.
		}
		if (mine === asking) timer = setTimeout(ask, REFRESH_MS);
	};
	timer = setTimeout(ask, wait);
}

function drop() {
	link.tv = link.status = link.starting = null;
	link.error = '';
	save();
	watch();
}

/** Take up the connection from before the page was loaded. Returns a stop function. */
export function startConnection(): () => void {
	try {
		const { at, ...tv } = JSON.parse(localStorage.getItem(KEY) ?? '{}');
		if (tv.screenId && at > Date.now() - LASTS_MS) link.tv = tv;
	} catch {
		// Not connected.
	}
	const onVisibility = () => watch(true);
	document.addEventListener('visibilitychange', onVisibility);
	watch(true);
	return () => {
		document.removeEventListener('visibilitychange', onVisibility);
		asking++;
		clearTimeout(timer);
		clearInterval(tick);
	};
}

/**
 * Connect to a TV with this video, or without it if the TV is playing
 * something. Throws when the TV is not there.
 */
export async function connect(tv: LinkedTv, video: Brief) {
	const status = await tvStatus(tv.screenId);
	const busy = status.on && isOn(status.state);
	if (!busy) await playOnTv(tv.screenId, video.id);
	// Only shows on the TV, so it is no error if this fails.
	else connectTv(tv.screenId, true).catch(() => {});
	link.tv = tv;
	link.error = '';
	link.starting = null;
	take(status);
	link.on = true;
	if (!busy) link.starting = { ...video, until: Date.now() + STARTING_MS };
	save();
	watch(false, 700);
}

/** What is playing on the TV goes on. */
export function disconnect() {
	const tv = link.tv;
	drop();
	if (tv) connectTv(tv.screenId, false).catch(() => {});
}

let plays = 0;
/** Play it on the connected TV, unless it is on there already. */
export async function playThere(video: Brief) {
	const tv = link.tv;
	if (!tv || connection.video?.id === video.id) return;
	const mine = ++plays;
	link.error = '';
	link.starting = { id: video.id, title: video.title, until: Date.now() + STARTING_MS };
	try {
		await playOnTv(tv.screenId, video.id);
	} catch (e) {
		if (mine !== plays || link.tv !== tv) return;
		link.starting = null;
		link.error = (e as Error).message;
		if (e instanceof TvError && e.code === 'tv-off') link.on = false;
	}
	if (mine === plays && link.tv === tv) watch(false, 700);
}

export async function control(command: TvCommand): Promise<boolean> {
	const tv = link.tv;
	if (!tv) return false;
	link.error = '';
	// Show it right away; the TV's own word follows.
	if (link.status && (command.do === 'pause' || command.do === 'resume')) {
		const time = connection.time;
		link.status = { ...link.status, time, is: command.do === 'pause' ? 'paused' : 'playing' };
		link.statusAt = link.now = Date.now();
	}
	if (link.status && command.do === 'seek') {
		link.status = { ...link.status, time: command.to };
		link.statusAt = link.now = Date.now();
	}
	asking++; // An answer from before this would show the old state.
	let done = true;
	try {
		await controlTv(tv.screenId, command);
	} catch (e) {
		done = false;
		if (link.tv === tv) link.error = (e as Error).message;
	}
	if (link.tv === tv) watch(false, 400);
	return done;
}
