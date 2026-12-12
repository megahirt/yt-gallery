<script lang="ts">
	import type { Video } from '$lib/types';
	import { formatFilmedDate, formatUploadDate } from '$lib/dates';
	import { hideCaptions, watchYouTubeState } from '$lib/youtube-state';

	const EXPAND_AFTER_MS = 5000;

	let { video }: { video: Video } = $props();

	let expanded = $state(false);
	let frame = $state<HTMLIFrameElement | null>(null);

	const filmed = $derived(video.videoDate ? formatFilmedDate(video.videoDate, 'long') : null);
	const uploaded = $derived(formatUploadDate(video.uploadDate, 'long'));
	const src = $derived(
		`https://www.youtube-nocookie.com/embed/${video.id}?autoplay=1&enablejsapi=1&cc_load_policy=0&origin=${encodeURIComponent(location.origin)}`
	);

	// Playing for a while fills the screen; pausing or ending brings the details back.
	$effect(() => {
		const el = frame;
		if (!el) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const stop = () => {
			clearTimeout(timer);
			timer = undefined;
		};
		const unwatch = watchYouTubeState(el, (state) => {
			if (state === 1) {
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
		});
		return () => {
			unwatch();
			stop();
			expanded = false;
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
				allow="autoplay; fullscreen; picture-in-picture"
			></iframe>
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
		font-size: 2rem;
		font-weight: 700;
		line-height: 1.25;
		color: var(--color-text);
	}
	.tv-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 10px;
		font-size: 1.125rem;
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
		font-size: 1rem;
	}
	.tv-tag-accent {
		background: var(--color-text);
		color: var(--color-bg);
	}
	.tv-description {
		margin-top: 20px;
		font-size: 1.125rem;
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
