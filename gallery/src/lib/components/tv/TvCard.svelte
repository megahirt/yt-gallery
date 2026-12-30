<script lang="ts">
	import type { Video } from '$lib/types';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { formatVideoDate } from '$lib/dates';

	// left, right, up, down: a CSS selector for what the remote goes to, where
	// the nearest thing on screen would be wrong.
	let {
		video,
		left,
		right,
		up,
		down
	}: { video: Video; left?: string; right?: string; up?: string; down?: string } = $props();

	const thumbnail = $derived(video.thumbnails.standard ?? video.thumbnails.high);

	function open() {
		goto(`${base}/video/${video.id}`);
	}
</script>

<div
	class="tv-card"
	role="button"
	tabindex="0"
	data-id={video.id}
	data-tv-left={left}
	data-tv-right={right}
	data-tv-up={up}
	data-tv-down={down}
	onclick={open}
	onkeydown={(e) => e.key === 'Enter' && open()}
>
	<div class="tv-thumb">
		{#if thumbnail}
			<img src={thumbnail.url} alt="" loading="lazy" />
		{/if}
		{#if video.duration}
			<span class="tv-duration">{video.duration}</span>
		{/if}
	</div>
	<div class="tv-card-title">{video.title}</div>
	<div class="tv-card-date">{formatVideoDate(video)}</div>
</div>

<style>
	.tv-card {
		cursor: pointer;
		border-radius: var(--radius);
		padding: 8px;
		outline: none;
		min-width: 0;
		transition:
			transform var(--transition-fast),
			background var(--transition-fast);
	}
	.tv-card:focus {
		background: var(--color-surface);
		outline: 4px solid var(--color-accent);
		outline-offset: 0;
		transform: scale(1.04);
		box-shadow: var(--shadow-lift);
	}
	.tv-thumb {
		position: relative;
		aspect-ratio: 16 / 9;
		overflow: hidden;
		border-radius: var(--radius-sm);
		background: var(--color-surface-alt);
	}
	.tv-thumb img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	.tv-duration {
		position: absolute;
		right: 6px;
		bottom: 6px;
		padding: 2px 8px;
		border-radius: 4px;
		background: rgba(0, 0, 0, 0.75);
		color: #fff;
		font-size: 0.875rem;
	}
	.tv-card-title {
		margin-top: 8px;
		font-family: var(--font-body);
		font-size: 1rem;
		font-weight: 600;
		line-height: 1.3;
		color: var(--color-text);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.tv-card-date {
		margin-top: 2px;
		font-size: 0.875rem;
		color: var(--color-text-soft);
	}
</style>
