<script lang="ts">
	import { getContext } from 'svelte';
	import { page } from '$app/state';
	import { base } from '$app/paths';
	import { SITE_NAME } from '$lib/config';
	import { videoStore } from '$lib/stores/videos.svelte';
	import type { Video } from '$lib/types';
	import { formatFilmedDate, formatUploadDate, videoTime, videoYear } from '$lib/dates';
	import { tv } from '$lib/tv.svelte';
	import TvVideo from '$lib/components/tv/TvVideo.svelte';
	import PlayOnTv from '$lib/components/PlayOnTv.svelte';
	import TvPanel from '$lib/components/TvPanel.svelte';
	import { connection } from '$lib/tv-connection.svelte';
	import VideoCard from '$lib/components/VideoCard.svelte';

	type VideoStore = {
		videos: Video[];
		loading: boolean;
		error: string;
		load: () => Promise<void>;
	};

	const store = getContext<VideoStore>('videoStore');

	// Apple's share symbol on Apple devices, the one Android and Windows use elsewhere.
	const IS_APPLE = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);

	const videoId = $derived(page.params.id);
	const video = $derived(store.videos.find((v) => v.id === videoId) ?? null);
	const thumbnail = $derived(video ? (video.thumbnails.standard ?? video.thumbnails.high) : null);

	// A link may be to a video of another site than the one being shown.
	let notFound = $state<string | null>(null);
	$effect(() => {
		const id = videoId;
		if (store.loading || video || !id || notFound === id) return;
		videoStore.showSiteWith((v) => v.id === id).then((found) => {
			if (!found) notFound = id;
		});
	});

	const uploadDate = $derived(video ? formatUploadDate(video.uploadDate, 'long') : '');

	const videoDateFormatted = $derived(
		video?.videoDate ? formatFilmedDate(video.videoDate, 'long', video.date_precision) : null
	);

	const sortTime = videoTime;

	type Context = { label: string; href: string | null; videos: Video[] };

	// The set this video is browsed within: the first of its collections that
	// has other videos, otherwise the other videos from the same year.
	const context = $derived.by<Context | null>(() => {
		const current = video;
		if (!current) return null;
		const pool = store.videos;
		const oldestFirst = (vs: Video[]) => [...vs].sort((a, b) => sortTime(a) - sortTime(b));

		for (const playlist of current.playlists) {
			const members = pool.filter((v) => v.playlists.some((p) => p.id === playlist.id));
			if (members.length > 1) {
				return {
					label: playlist.title,
					href: `${base}/?collection=${encodeURIComponent(playlist.title)}`,
					videos: oldestFirst(members)
				};
			}
		}

		const year = videoYear(current);
		const sameYear = pool.filter((v) => videoYear(v) === year);
		if (sameYear.length > 1) {
			return { label: String(year), href: null, videos: oldestFirst(sameYear) };
		}
		return null;
	});

	const position = $derived(context ? context.videos.findIndex((v) => v.id === videoId) : -1);
	const prevVideo = $derived(context && position > 0 ? context.videos[position - 1] : null);
	const nextVideo = $derived(
		context && position >= 0 && position < context.videos.length - 1
			? context.videos[position + 1]
			: null
	);
	const moreVideos = $derived.by<Video[]>(() => {
		if (!context) return [];
		return context.videos
			.filter((v) => v.id !== videoId)
			.reverse()
			.slice(0, 4);
	});

	let playing = $state(false);
	let copied = $state(false);

	// Moving to another video reuses this page, so stop the previous player.
	$effect(() => {
		videoId;
		connection.tv; // It goes on on the TV.
		playing = false;
	});

	// The standalone page of this video (scripts/share-pages.mjs). It is at the
	// root of the domain, so the link doesn't tell which site it was copied on.
	// Copies the link and, where there is one, opens the system's share menu.
	function shareVideo() {
		if (!video) return;
		const url = `${location.origin}/v/${video.id}`;
		// Both start right away: browsers only allow them straight from a click.
		navigator.clipboard?.writeText(url).then(
			() => {
				copied = true;
				setTimeout(() => (copied = false), 2000);
			},
			() => {}
		);
		// Closing the menu without sharing rejects too, which is fine.
		navigator.share?.({ title: video.title, url }).catch(() => {});
	}
</script>

<svelte:head>
	<title>{video?.title ?? 'Video'} — {SITE_NAME}</title>
</svelte:head>

{#if tv.on}
	{#if store.loading || (!video && notFound !== videoId)}
		<p class="state-msg">Loading...</p>
	{:else if !video}
		<p class="state-msg">Video not found.</p>
	{:else}
		<TvVideo {video} />
	{/if}
{:else}
<div class="page-shell">
	<!-- Top bar -->
	<div class="topbar">
		<div class="topbar-inner">
			<a href="{base}/" class="back-link">
				<svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" />
				</svg>
				Back to Gallery
			</a>

			{#if video}
				<div class="actions">
					<span class="copied" role="status">{copied ? 'Link copied' : ''}</span>
					<button onclick={shareVideo} class="action-btn icon-btn" title="Share" aria-label="Share">
						<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" data-style={IS_APPLE ? 'apple' : 'other'}>
							{#if IS_APPLE}
								<path d="M12 15V3M8 6.5L12 2.5l4 4M8 10H6a1 1 0 00-1 1v9a1 1 0 001 1h12a1 1 0 001-1v-9a1 1 0 00-1-1h-2" />
							{:else}
								<circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" />
								<path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" />
							{/if}
						</svg>
					</button>
					<PlayOnTv {video} />
					<a
						href="https://www.youtube.com/watch?v={video.id}"
						target="_blank"
						rel="noopener noreferrer"
						class="action-btn"
					>
						<svg class="h-4 w-4 icon-yt" viewBox="0 0 24 24" fill="currentColor">
							<path d="M23.498 6.186a3.016 3.016 0 00-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 00.502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 002.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 002.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
						</svg>
						Watch on YouTube
					</a>
				</div>
			{/if}
		</div>
	</div>

	<!-- Content -->
	<div class="content">
		{#if store.loading || (!video && notFound !== videoId)}
			<p class="state-msg">Loading...</p>
		{:else if !video}
			<p class="state-msg">Video not found.</p>
		{:else}
			<!-- Player -->
			<div class="player-wrap">
				{#if connection.tv}
					<TvPanel {video} thumbnail={thumbnail?.url} />
				{:else if playing}
					<iframe
						src="https://www.youtube-nocookie.com/embed/{video.id}?autoplay=1"
						title={video.title}
						class="aspect-video w-full"
						allow="autoplay; fullscreen; picture-in-picture"
						allowfullscreen
					></iframe>
				{:else}
					<button
						onclick={() => (playing = true)}
						class="play-button group relative block w-full"
						aria-label="Play {video.title}"
					>
						{#if thumbnail}
							<img src={thumbnail.url} alt={video.title} class="aspect-video w-full object-cover" />
						{:else}
							<div class="aspect-video w-full" style="background: var(--color-surface-alt);"></div>
						{/if}
						<div class="play-overlay">
							<div class="play-circle">
								<svg class="ml-1 h-7 w-7" fill="currentColor" viewBox="0 0 24 24" style="color: var(--color-text);">
									<path d="M8 5v14l11-7z" />
								</svg>
							</div>
						</div>
					</button>
				{/if}
			</div>

			{#if prevVideo || nextVideo}
				<nav class="prev-next" aria-label="Previous and next in {context?.label}">
					{#if prevVideo}
						<a href="{base}/video/{prevVideo.id}" class="step-link">
							<svg class="h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
								<path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" />
							</svg>
							<span class="step-text">
								<span class="step-label">Previous in {context?.label}</span>
								<span class="step-title">{prevVideo.title}</span>
							</span>
						</a>
					{/if}
					{#if nextVideo}
						<a href="{base}/video/{nextVideo.id}" class="step-link step-next">
							<span class="step-text">
								<span class="step-label">Next in {context?.label}</span>
								<span class="step-title">{nextVideo.title}</span>
							</span>
							<svg class="h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
								<path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
							</svg>
						</a>
					{/if}
				</nav>
			{/if}

			<!-- Metadata -->
			<div class="meta-card">
				<h1 class="video-title">{video.title}</h1>

				<div class="meta-row">
					{#if videoDateFormatted}
						<span>Filmed {videoDateFormatted}</span>
					{:else}
						<span>Uploaded {uploadDate}</span>
					{/if}
					{#if video.duration}
						<span>·</span>
						<span>{video.duration}</span>
					{/if}
				</div>

				{#if video.playlists.length > 0 || video.tags.length > 0}
					<div class="tags-row">
						{#each video.playlists as playlist (playlist.id)}
							<a href="{base}/?collection={encodeURIComponent(playlist.title)}" class="tag tag-accent">{playlist.title}</a>
						{/each}
						{#each video.tags as tag (tag)}
							<a href="{base}/?q={encodeURIComponent(tag)}" class="tag">#{tag}</a>
						{/each}
					</div>
				{/if}

				{#if video.description}
					<div class="description">
						<p class="description-text">{video.description}</p>
					</div>
				{/if}
			</div>

			{#if moreVideos.length > 0 && context}
				<section class="more">
					<div class="more-head">
						<h2 class="more-title">More from {context.label}</h2>
						{#if context.href}
							<a href={context.href} class="more-all">See all {context.videos.length}</a>
						{/if}
					</div>
					<div class="more-grid">
						{#each moreVideos as other (other.id)}
							<VideoCard video={other} />
						{/each}
					</div>
				</section>
			{/if}
		{/if}
	</div>
</div>
{/if}

<style>
	.page-shell {
		min-height: 100vh;
		background: var(--color-bg);
	}

	.topbar {
		position: sticky;
		top: 0;
		z-index: 10;
		background: var(--color-surface);
		border-bottom: 1px solid var(--color-border);
		padding: 12px 16px;
	}

	.topbar-inner {
		max-width: 56rem;
		margin: 0 auto;
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.back-link {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: var(--text-small);
		font-weight: 500;
		color: var(--color-text-soft);
		text-decoration: none;
		transition: color var(--transition-fast);
	}
	.back-link:hover { color: var(--color-accent); }

	.actions {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.action-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		padding: 6px 12px;
		font-size: var(--text-small);
		color: var(--color-text-soft);
		background: transparent;
		cursor: pointer;
		text-decoration: none;
		transition: background var(--transition-fast), color var(--transition-fast);
	}
	.action-btn:hover {
		background: var(--color-surface-alt);
		color: var(--color-text);
	}

	.icon-btn { padding: 8px; }

	.copied {
		font-size: var(--text-small);
		color: var(--color-text-soft);
	}
	.icon-yt { color: #c0392b; }

	.content {
		max-width: 56rem;
		margin: 0 auto;
		padding: 24px 16px;
	}

	.state-msg {
		text-align: center;
		margin-top: 32px;
		color: var(--color-text-soft);
	}

	.player-wrap {
		border-radius: var(--radius);
		overflow: hidden;
		background: #1a1614;
		box-shadow: var(--shadow-lift);
	}

	.play-button {
		background: none;
		border: none;
		padding: 0;
		cursor: pointer;
	}

	.play-overlay {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		background: rgba(47, 42, 38, 0.2);
		transition: background var(--transition-base);
	}
	.play-button:hover .play-overlay {
		background: rgba(47, 42, 38, 0.32);
	}

	.play-circle {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 64px;
		height: 64px;
		border-radius: 50%;
		background: rgba(245, 243, 239, 0.92);
		box-shadow: var(--shadow-lift);
		transition: transform var(--transition-base);
	}
	.play-button:hover .play-circle {
		transform: scale(1.06);
	}

	.meta-card {
		margin-top: 16px;
		background: var(--color-surface);
		border-radius: var(--radius);
		box-shadow: var(--shadow-soft);
		padding: 24px;
	}

	.video-title {
		font-family: var(--font-heading);
		font-size: var(--text-h2);
		font-weight: 700;
		color: var(--color-text);
		line-height: 1.25;
		letter-spacing: 0.01em;
	}

	.meta-row {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 10px;
		font-size: var(--text-small);
		color: var(--color-text-soft);
	}

	.tags-row {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 16px;
	}

	.tag {
		display: inline-block;
		text-decoration: none;
		background: var(--color-surface-alt);
		color: var(--color-text);
		border-radius: 999px;
		padding: 3px 12px;
		font-size: var(--text-small);
	}
	.tag-accent {
		background: var(--color-text);
		color: var(--color-bg);
	}

	.prev-next {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
		gap: 12px;
		margin-top: 16px;
	}

	.step-link {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 64px;
		padding: 10px 16px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		color: var(--color-text-soft);
		text-decoration: none;
		transition: background var(--transition-fast);
	}
	.step-link:hover {
		background: var(--color-surface);
	}
	.step-next {
		justify-content: flex-end;
		text-align: right;
	}

	.step-text {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.step-label {
		font-size: 12px;
		color: var(--color-text-soft);
	}

	.step-title {
		font-family: var(--font-heading);
		font-size: 0.9375rem;
		font-weight: 600;
		line-height: 1.35;
		color: var(--color-text);
	}

	.more {
		margin-top: 32px;
	}

	.more-head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 12px;
	}

	.more-title {
		font-family: var(--font-heading);
		font-size: var(--text-h3);
		font-weight: 600;
		color: var(--color-text);
	}

	.more-all {
		font-size: var(--text-small);
		font-weight: 500;
		color: var(--color-text);
		text-decoration: underline;
	}

	.more-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
		gap: 20px 12px;
	}

	.description {
		margin-top: 20px;
		padding-top: 16px;
		border-top: 1px solid var(--color-border);
	}


	.description-text {
		font-size: var(--text-small);
		color: var(--color-text);
		white-space: pre-wrap;
		line-height: var(--leading-relaxed);
	}
</style>
