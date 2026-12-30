<script lang="ts">
	import type { Video } from '$lib/types';
	import TvScrub from './TvScrub.svelte';
	import { connection, control, playThere } from '$lib/tv-connection.svelte';

	// On a video's page while connected to a TV: the picture plays it there, and
	// the controls are below.
	let { video, thumbnail }: { video: Video; thumbnail?: string } = $props();

	const here = $derived(connection.video?.id === video.id);
	let note = $state('');
	let dragged = $state<number | null>(null);
	$effect(() => {
		video.id;
		note = '';
	});

	const clock = (seconds: number) => {
		const s = Math.floor(seconds);
		const parts = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
		if (!parts[0]) parts.shift();
		return parts.map((n, i) => (i ? String(n).padStart(2, '0') : n)).join(':');
	};

	async function playNext() {
		if (await control({ do: 'queue', videoId: video.id })) note = 'It will play next.';
	}
</script>

<div class="picture">
	{#if thumbnail}<img src={thumbnail} alt="" class="aspect-video w-full object-cover" />{:else}<div class="aspect-video w-full"></div>{/if}
	<div class="cover">
		{#if here}
			<p>{connection.starting ? 'Starting on' : connection.paused ? 'Paused on' : 'Playing on'} {connection.tv?.name}</p>
		{:else}
			<button class="main" onclick={() => playThere(video)}>Play on {connection.tv?.name}</button>
			{#if connection.video}
				<button onclick={playNext}>Play next</button>
			{/if}
			{#if note}<p role="status">{note}</p>{/if}
		{/if}
	</div>
</div>
{#if here && !connection.starting}
	<div class="scrub">
		<span>{clock(dragged ?? connection.time)}</span>
		<TvScrub ondrag={(time) => (dragged = time)} />
		<span>{connection.duration ? clock(connection.duration) : ''}</span>
	</div>
	<div class="controls">
		<button onclick={() => control({ do: 'skip', by: -10 })} aria-label="Back 10 seconds">−10 s</button>
		<button class="main" onclick={() => control({ do: connection.paused ? 'resume' : 'pause' })}>{connection.paused ? 'Play' : 'Pause'}</button>
		<button onclick={() => control({ do: 'skip', by: 10 })} aria-label="Forward 10 seconds">+10 s</button>
	</div>
	{#if connection.queued}
		<p class="queue">
			Up next: {connection.queued}
			{connection.queued === 1 ? 'video' : 'videos'}
			<button onclick={() => control({ do: 'next' })}>Skip to it</button>
		</p>
	{/if}
{/if}

<style>
	.picture { position: relative; }
	.cover {
		position: absolute;
		inset: 0;
		display: flex;
		flex-wrap: wrap;
		align-content: center;
		align-items: center;
		justify-content: center;
		gap: 10px;
		padding: 16px;
		background: rgba(47, 42, 38, 0.6);
		color: #fff;
	}
	.cover p {
		font-size: 1.125rem;
		font-weight: 600;
		text-align: center;
	}
	.cover p[role='status'] { flex-basis: 100%; }
	button {
		padding: 12px 14px;
		white-space: nowrap;
		border-radius: var(--radius-sm);
		background: var(--color-surface-alt);
		color: var(--color-text);
		font-size: var(--text-small);
		font-weight: 600;
		cursor: pointer;
	}
	.cover .main { background: #fff; }
	.controls .main {
		min-width: 88px;
		background: var(--color-text);
		color: var(--color-bg);
	}
	.controls,
	.queue {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding: 12px;
		background: var(--color-surface);
	}
	.controls,
	.queue { padding-top: 0; }
	.scrub {
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 10px 12px;
		background: var(--color-surface);
	}
	.scrub span {
		min-width: 3.2em;
		font-size: var(--text-small);
		color: var(--color-text-soft);
		font-variant-numeric: tabular-nums;
		text-align: center;
	}
</style>
