const ORIGINS = ['https://www.youtube.com', 'https://www.youtube-nocookie.com'];
const RETRY_MS = 500;
const MAX_TRIES = 20;

interface PlayerInfo {
	state: number | null;
	time: number | null;
	duration: number | null;
}

function playerInfo(data: unknown): PlayerInfo | null {
	let msg: unknown = data;
	if (typeof data === 'string') {
		try {
			msg = JSON.parse(data);
		} catch {
			return null;
		}
	}
	if (!msg || typeof msg !== 'object') return null;
	const { event, info } = msg as { event?: string; info?: unknown };
	if (event === 'onStateChange' && typeof info === 'number') return { state: info, time: null, duration: null };
	if ((event === 'infoDelivery' || event === 'initialDelivery') && info && typeof info === 'object') {
		const { playerState, currentTime, duration } = info as Record<string, unknown>;
		return {
			state: typeof playerState === 'number' ? playerState : null,
			time: typeof currentTime === 'number' ? currentTime : null,
			duration: typeof duration === 'number' && duration > 0 ? duration : null
		};
	}
	return null;
}

/**
 * Report the player state (1 playing, 2 paused, 0 ended, 3 buffering) of a
 * YouTube embed, and, when `onTime` is given, its position and length in
 * seconds as the player reports them. Only messages from this frame are
 * used. Returns an unsubscribe function.
 */
export function watchYouTubeState(
	frame: HTMLIFrameElement,
	onState: (state: number) => void,
	onTime?: (time: number | null, duration: number | null) => void
): () => void {
	let heard = false;
	let tries = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;

	function onMessage(e: MessageEvent) {
		if (e.source !== frame.contentWindow || !ORIGINS.includes(e.origin)) return;
		heard = true;
		const info = playerInfo(e.data);
		if (!info) return;
		if (onTime && (info.time !== null || info.duration !== null)) onTime(info.time, info.duration);
		if (info.state !== null) onState(info.state);
	}

	// Ask the embed to start sending events; retry until it answers.
	function listen() {
		if (heard || tries >= MAX_TRIES) return;
		tries++;
		frame.contentWindow?.postMessage(
			JSON.stringify({ event: 'listening', id: 'page', channel: 'widget' }),
			'*'
		);
		timer = setTimeout(listen, RETRY_MS);
	}

	function onLoad() {
		clearTimeout(timer);
		heard = false;
		tries = 0;
		listen();
	}

	window.addEventListener('message', onMessage);
	frame.addEventListener('load', onLoad);
	// The frame may have loaded before we attached.
	if (frame.contentDocument?.readyState === 'complete') onLoad();

	return () => {
		window.removeEventListener('message', onMessage);
		frame.removeEventListener('load', onLoad);
		clearTimeout(timer);
	};
}

/** Send an iframe API command (e.g. `unloadModule`) to a YouTube embed. */
export function sendYouTubeCommand(frame: HTMLIFrameElement, func: string, args: unknown[] = []): void {
	frame.contentWindow?.postMessage(
		JSON.stringify({ event: 'command', func, args, id: 'page', channel: 'widget' }),
		'*'
	);
}

/**
 * Turn captions off. `cc_load_policy=0` in the embed URL is only a hint, and
 * the player can still switch captions on (the viewer's YouTube or device
 * caption setting, or a video that defaults to them), so unload the
 * captions module whenever playback starts.
 */
export function hideCaptions(frame: HTMLIFrameElement): void {
	sendYouTubeCommand(frame, 'unloadModule', ['captions']);
	sendYouTubeCommand(frame, 'unloadModule', ['cc']);
}
