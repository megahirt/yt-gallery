<script lang="ts">
	import { base } from '$app/paths';
	import { connection, control, disconnect } from '$lib/tv-connection.svelte';

	// The thin bar at the bottom of every page while connected to a TV.
	const tv = $derived(connection.tv);
	const video = $derived(connection.video);

	// The pages end above it (app.css).
	$effect(() => {
		document.documentElement.toggleAttribute('data-tv-bar', !!tv);
		return () => document.documentElement.removeAttribute('data-tv-bar');
	});
</script>

{#if tv}
	<aside class="tv-bar" aria-label="Connected to {tv.name}">
		{#if connection.duration}
			<div class="done" style:width="{(connection.time / connection.duration) * 100}%"></div>
		{/if}
		<button class="tv-icon" onclick={disconnect} title="Disconnect from {tv.name}" aria-label="Disconnect from {tv.name}">
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<rect x="2.5" y="4" width="19" height="13" rx="2" /><path d="M8 21h8" /><path d="M10.5 8v5l4-2.5z" fill="currentColor" />
			</svg>
		</button>
		<div class="text" role="status">
			{#if connection.error || !connection.on}
				<span class="title">{connection.error || `${tv.name} is not answering`}</span>
			{:else if video}
				<a class="title" href="{base}/video/{video.id}">{video.title}</a>
				<span class="where">{connection.starting ? 'Starting on' : connection.paused ? 'Paused on' : 'Playing on'} {tv.name}</span>
			{:else}
				<span class="title">Connected to {tv.name}</span>
				<span class="where">Tap a video to play it there</span>
			{/if}
		</div>
		{#if video && !connection.starting}
			<button onclick={() => control({ do: connection.paused ? 'resume' : 'pause' })} aria-label={connection.paused ? 'Resume on TV' : 'Pause on TV'}>
				<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
					<path d={connection.paused ? 'M8 5v14l11-7z' : 'M7 5h4v14H7zM13 5h4v14h-4z'} />
				</svg>
			</button>
		{/if}
	</aside>
{/if}

<style>
	.tv-bar {
		position: fixed;
		inset: auto 0 0;
		/* over the page, under the sidebar when that slides in */
		z-index: 25;
		display: flex;
		align-items: center;
		gap: 4px;
		height: var(--tv-bar);
		padding: 0 6px env(safe-area-inset-bottom);
		background: var(--color-text);
		color: var(--color-bg);
	}
	.done {
		position: absolute;
		top: 0;
		left: 0;
		height: 2px;
		background: var(--color-accent);
	}
	button {
		flex-shrink: 0;
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border-radius: 999px;
		cursor: pointer;
	}
	.tv-icon { color: #e3b98c; }
	button svg {
		width: 22px;
		height: 22px;
	}
	.text {
		flex: 1;
		min-width: 0;
		line-height: 1.25;
	}
	.title,
	.where {
		display: block;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.title {
		font-size: var(--text-small);
		font-weight: 600;
	}
	.where {
		font-size: 0.75rem;
		opacity: 0.8;
	}
</style>
