<script lang="ts">
	import { untrack } from 'svelte';
	import type { Video } from '$lib/types';
	import { formatFilmedDate, formatUploadDate } from '$lib/dates';
	import { reportState, type TvPlayer, type TvState } from '$lib/tv-remote.svelte';
	import { hideCaptions, sendYouTubeCommand, watchYouTubeState } from '$lib/youtube-state';

	const EXPAND_AFTER_MS = 3000;
	// `autoplay=1` often leaves the player loaded but not playing on the TV, so
	// ask it to play until the video is moving.
	const START_RETRY_MS = 1000;
	const START_TRIES = 20;
	// How long the time stays up after playing starts or the remote skips.
	const SHOW_TIME_MS = 4000;
	// A reported position this far from where we expected means a skip.
	const JUMP_S = 2;

	let { video }: { video: Video } = $props();

	let expanded = $state(false);
	let frame = $state<HTMLIFrameElement | null>(null);
	// -1 not started, 0 ended, 1 playing, 2 paused, 3 buffering (YouTube's numbers).
	let playerState = $state(-1);
	let started = $state(false);
	let reported = $state({ time: 0, at: 0 });
	let reportedDuration = $state(0);
	let now = $state(Date.now());
	let showTimeUntil = $state(0);

	const filmed = $derived(video.videoDate ? formatFilmedDate(video.videoDate, 'long', video.date_precision) : null);
	const uploaded = $derived(formatUploadDate(video.uploadDate, 'long'));
	const thumbnail = $derived(video.thumbnails.standard?.url ?? video.thumbnails.high?.url ?? null);
	// YouTube's own controls, logo, info cards and related videos are off; the
	// remote drives the player through the iframe API, and this page draws
	// the progress.
	const src = $derived(
		`https://www.youtube-nocookie.com/embed/${video.id}?autoplay=1&enablejsapi=1&cc_load_policy=0&controls=0&disablekb=1&fs=0&rel=0&iv_load_policy=3&playsinline=1&origin=${encodeURIComponent(location.origin)}`
	);
	const duration = $derived(reportedDuration || parseDuration(video.duration));
	const position = $derived.by(() => {
		let t = reported.time;
		if (playerState === 1 && reported.at) t += (now - reported.at) / 1000;
		return duration ? Math.min(Math.max(t, 0), duration) : Math.max(t, 0);
	});
	const showTime = $derived(playerState !== 1 || now < showTimeUntil);

	function parseDuration(text: string | undefined): number {
		if (!text) return 0;
		const parts = text.split(':').map(Number);
		if (parts.some((n) => !Number.isFinite(n))) return 0;
		return parts.reduce((total, n) => total * 60 + n, 0);
	}

	function clock(seconds: number): string {
		const s = Math.floor(seconds);
		const h = Math.floor(s / 3600);
		const m = Math.floor((s % 3600) / 60);
		const ss = String(s % 60).padStart(2, '0');
		return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
	}

	function revealTime() {
		now = Date.now();
		showTimeUntil = now + SHOW_TIME_MS;
	}

	// For a mouse (TV mode on a laptop): the layer over the player takes the
	// click, so YouTube's own overlays never appear.
	function toggle() {
		if (!frame) return;
		sendYouTubeCommand(frame, playerState === 1 || playerState === 3 ? 'pauseVideo' : 'playVideo');
	}

	// For a phone that is linked to this TV.
	const controls: TvPlayer = {
		play: () => frame && sendYouTubeCommand(frame, 'playVideo'),
		pause: () => frame && sendYouTubeCommand(frame, 'pauseVideo'),
		skip: (seconds) => seekTo(position + seconds),
		seek: (time) => seekTo(time),
		restart: () => {
			seekTo(0);
			controls.play();
		}
	};
	function seekTo(time: number) {
		if (!frame) return;
		now = Date.now();
		const to = Math.max(0, duration ? Math.min(time, duration - 1) : time);
		sendYouTubeCommand(frame, 'seekTo', [to, true]);
		reported = { time: to, at: now };
		revealTime();
		tellPhone();
	}
	const STATES: Record<number, TvState['is']> = { 0: 'ended', 1: 'playing', 2: 'paused' };
	function tellPhone() {
		now = Date.now();
		reportState(
			{ videoId: video.id, title: video.title, is: STATES[playerState] ?? 'loading', time: position, duration },
			controls
		);
	}

	// Tick while playing so the progress moves between the player's reports.
	$effect(() => {
		if (playerState !== 1) return;
		const tick = setInterval(() => (now = Date.now()), 250);
		return () => clearInterval(tick);
	});

	// Playing for a while fills the screen; pausing or ending brings the details back.
	$effect(() => {
		const el = frame;
		if (!el) return;
		playerState = -1;
		started = false;
		reported = { time: 0, at: 0 };
		reportedDuration = 0;
		untrack(tellPhone);
		let timer: ReturnType<typeof setTimeout> | undefined;
		const stop = () => {
			clearTimeout(timer);
			timer = undefined;
		};
		let tries = 0;
		const starter = setInterval(() => {
			if (playerState !== 1) sendYouTubeCommand(el, 'playVideo');
			if (++tries >= START_TRIES) clearInterval(starter);
		}, START_RETRY_MS);
		const unwatch = watchYouTubeState(
			el,
			(state) => {
				const was = playerState;
				playerState = state;
				if (was !== state) tellPhone();
				if (state === 1) {
					started = true;
					if (was !== 1) revealTime();
					hideCaptions(el);
					if (timer === undefined && !expanded) {
						timer = setTimeout(() => {
							timer = undefined;
							expanded = true;
						}, EXPAND_AFTER_MS);
					}
				} else if (state === 2 || state === 0) {
					stop();
					expanded = false;
				}
			},
			(time, total) => {
				if (total) reportedDuration = total;
				if (time === null) return;
				// It is moving: from here on a pause is the viewer's.
				if (time > 0.5) clearInterval(starter);
				const jumped = Math.abs(time - position) > JUMP_S;
				if (jumped) revealTime();
				reported = { time, at: Date.now() };
				if (jumped) tellPhone();
			}
		);
		return () => {
			unwatch();
			clearInterval(starter);
			stop();
			expanded = false;
			reportState(null);
		};
	});
</script>

<div class="tv-video" data-expanded={expanded}>
	{#key video.id}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="tv-player" tabindex="0" role="group" aria-label="Video player">
			<iframe
				bind:this={frame}
				{src}
				title={video.title}
				allow="autoplay; picture-in-picture"
			></iframe>
			<!-- Over the player: keeps YouTube's hover overlays away, and covers
			     the player before it starts, while paused and at the end. -->
			<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
			<div class="tv-cover" data-state={started ? playerState : -1} onclick={toggle}>
				{#if (!started || playerState === 0) && thumbnail}
					<img class="tv-cover-thumb" src={thumbnail} alt="" />
				{/if}
				{#if started && playerState === 2}
					<span class="tv-cover-icon" aria-hidden="true"><i></i><i></i></span>
				{/if}
				<div class="tv-progress" data-show-time={showTime}>
					{#if duration}
						<div class="tv-progress-times">
							<span class="tv-progress-now">{clock(position)}</span>
							<span class="tv-progress-total">{clock(duration)}</span>
						</div>
					{/if}
					<div class="tv-progress-track">
						<div
							class="tv-progress-fill"
							style:width={duration ? `${(position / duration) * 100}%` : '0%'}
						></div>
					</div>
				</div>
			</div>
		</div>
	{/key}

	<div class="tv-details">
		<h1 class="tv-title">{video.title}</h1>
		<div class="tv-meta">
			<span>{filmed ? `Filmed ${filmed}` : `Uploaded ${uploaded}`}</span>
			{#if video.duration}
				<span>·</span>
				<span>{video.duration}</span>
			{/if}
		</div>
		{#if video.playlists.length > 0 || video.tags.length > 0}
			<div class="tv-tags">
				{#each video.playlists as playlist (playlist.id)}
					<span class="tv-tag tv-tag-accent">{playlist.title}</span>
				{/each}
				{#each video.tags as tag (tag)}
					<span class="tv-tag">#{tag}</span>
				{/each}
			</div>
		{/if}
		{#if video.description}
			<p class="tv-description">{video.description}</p>
		{/if}
	</div>
</div>

<style>
	.tv-video {
		display: grid;
		grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
		gap: 32px;
		height: 100vh;
		padding: 32px 48px;
		box-sizing: border-box;
		background: var(--color-bg);
		align-items: center;
	}

	.tv-player {
		position: relative;
		aspect-ratio: 16 / 9;
		background: #000;
		border-radius: var(--radius);
		overflow: hidden;
	}
	.tv-player:focus-visible {
		outline: 4px solid var(--color-accent);
		outline-offset: 4px;
	}
	.tv-player iframe {
		display: block;
		width: 100%;
		height: 100%;
		border: 0;
	}

	.tv-cover {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
	}
	.tv-cover[data-state='-1'],
	.tv-cover[data-state='0'] {
		background: #000;
	}
	.tv-cover[data-state='2'] {
		background: rgba(0, 0, 0, 0.55);
	}
	.tv-cover-thumb {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}
	.tv-cover-icon {
		position: relative;
		display: flex;
		gap: 18px;
		opacity: 0.9;
	}
	.tv-cover-icon i {
		width: 18px;
		height: 72px;
		border-radius: 4px;
		background: #fff;
		box-shadow: 0 0 12px rgba(0, 0, 0, 0.5);
	}

	.tv-progress {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		padding: 0 24px 16px;
		background: linear-gradient(transparent, rgba(0, 0, 0, 0.55));
		transition: background 0.3s;
	}
	.tv-progress[data-show-time='false'] {
		padding-bottom: 0;
		padding-left: 0;
		padding-right: 0;
		background: transparent;
	}
	.tv-progress-times {
		display: flex;
		justify-content: space-between;
		color: #fff;
		font-size: 22px;
		font-variant-numeric: tabular-nums;
		text-shadow: 0 1px 3px rgba(0, 0, 0, 0.8);
		padding-bottom: 8px;
	}
	.tv-progress[data-show-time='false'] .tv-progress-times {
		display: none;
	}
	.tv-progress-track {
		height: 6px;
		background: rgba(255, 255, 255, 0.3);
		border-radius: 3px;
		overflow: hidden;
	}
	.tv-progress[data-show-time='false'] .tv-progress-track {
		height: 4px;
		border-radius: 0;
	}
	.tv-progress-fill {
		height: 100%;
		background: var(--color-accent);
	}

	.tv-video[data-expanded='true'] .tv-player {
		position: fixed;
		inset: 0;
		z-index: 50;
		aspect-ratio: auto;
		border-radius: 0;
		background: #000;
	}
	.tv-video[data-expanded='true'] .tv-details {
		visibility: hidden;
	}

	.tv-details {
		min-width: 0;
		max-height: 100%;
		overflow: hidden;
	}
	.tv-title {
		font-family: var(--font-heading);
		font-size: 1.75rem;
		font-weight: 700;
		line-height: 1.25;
		color: var(--color-text);
	}
	.tv-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 10px;
		font-size: 1rem;
		color: var(--color-text-soft);
	}
	.tv-tags {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 16px;
	}
	.tv-tag {
		background: var(--color-surface-alt);
		color: var(--color-text);
		border-radius: 999px;
		padding: 4px 14px;
		font-size: 0.9375rem;
	}
	.tv-tag-accent {
		background: var(--color-text);
		color: var(--color-bg);
	}
	.tv-description {
		margin-top: 20px;
		font-size: 1rem;
		line-height: 1.5;
		color: var(--color-text);
		white-space: pre-wrap;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 8;
		line-clamp: 8;
		overflow: hidden;
	}
</style>
