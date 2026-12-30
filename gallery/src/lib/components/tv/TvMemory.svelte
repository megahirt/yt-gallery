<script lang="ts">
	import type { Video } from '$lib/types';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { buildMemories, memoryMeta } from '$lib/memories';

	let { videos, left, down }: { videos: Video[]; left?: string; down?: string } = $props();

	const KEY = 'tvMemory';

	const memories = $derived(buildMemories(videos));

	function stored(): string | null {
		try {
			return sessionStorage.getItem(KEY);
		} catch {
			return null;
		}
	}

	function remember(id: string) {
		try {
			sessionStorage.setItem(KEY, id);
		} catch {
			// private mode etc.: the memory just changes on each visit
		}
	}

	// Keep the same memory for the whole visit, so Back from a memory video
	// returns to it, until "Another memory" picks a new one.
	let pickedId = $state<string | null>(stored());

	const index = $derived.by(() => {
		const i = memories.findIndex((m) => m.video.id === pickedId);
		return i >= 0 ? i : 0;
	});
	const memory = $derived(memories[index] ?? null);
	const thumbnail = $derived(
		memory ? (memory.video.thumbnails.standard ?? memory.video.thumbnails.high) : null
	);

	$effect(() => {
		if (memory && memory.video.id !== pickedId) {
			pickedId = memory.video.id;
			remember(memory.video.id);
		}
	});

	function open() {
		if (memory) goto(`${base}/video/${memory.video.id}`);
	}

	function another() {
		const next = memories[(index + 1) % memories.length];
		pickedId = next.video.id;
		remember(next.video.id);
	}
</script>

{#if memory}
	<section class="tv-memory" aria-label="Featured memory">
		<div
			class="tv-memory-main"
			role="button"
			tabindex="0"
			data-id={memory.video.id}
			data-tv-left={left}
			data-tv-down={down}
			aria-label="Watch {memory.video.title}"
			onclick={open}
			onkeydown={(e) => e.key === 'Enter' && open()}
		>
			<div class="tv-memory-thumb">
				{#if thumbnail}
					<img src={thumbnail.url} alt="" />
				{/if}
				<span class="tv-memory-play" aria-hidden="true">
					<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
				</span>
				{#if memory.video.duration}
					<span class="tv-memory-duration">{memory.video.duration}</span>
				{/if}
			</div>
			<div class="tv-memory-body">
				<p class="tv-memory-eyebrow">{memory.eyebrow}</p>
				<h2 class="tv-memory-title">{memory.video.title}</h2>
				<p class="tv-memory-meta">{memoryMeta(memory.video)}</p>
			</div>
		</div>
		{#if memories.length > 1}
			<button class="tv-memory-another" type="button" onclick={another}>Another memory</button>
		{/if}
	</section>
{/if}

<style>
	.tv-memory {
		display: flex;
		align-items: center;
		gap: 24px;
		margin: 0 0 8px;
	}
	.tv-memory-main {
		flex: 0 1 680px;
		min-width: 0;
		display: flex;
		align-items: stretch;
		overflow: hidden;
		cursor: pointer;
		border-radius: var(--radius);
		background: var(--color-surface);
		box-shadow: var(--shadow-soft);
		outline: none;
		transition: transform var(--transition-fast);
	}
	.tv-memory-main:focus {
		outline: 4px solid var(--color-accent);
		transform: scale(1.02);
		box-shadow: var(--shadow-lift);
	}
	.tv-memory-thumb {
		position: relative;
		flex: 0 0 280px;
		aspect-ratio: 16 / 9;
		display: flex;
		align-items: center;
		justify-content: center;
		background: var(--color-surface-alt);
	}
	.tv-memory-thumb img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.tv-memory-play {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 52px;
		height: 52px;
		padding-left: 3px;
		border-radius: 50%;
		background: rgba(245, 243, 239, 0.92);
		color: var(--color-text);
	}
	.tv-memory-play svg {
		width: 26px;
		height: 26px;
	}
	.tv-memory-duration {
		position: absolute;
		right: 10px;
		bottom: 10px;
		padding: 2px 8px;
		border-radius: 4px;
		background: rgba(0, 0, 0, 0.75);
		color: #fff;
		font-size: 0.875rem;
	}
	.tv-memory-body {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 6px;
		padding: 12px 24px;
	}
	.tv-memory-eyebrow {
		font-size: 0.8125rem;
		font-weight: 600;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--color-text-soft);
	}
	.tv-memory-title {
		font-family: var(--font-heading);
		font-size: 1.5rem;
		font-weight: 700;
		line-height: 1.2;
		color: var(--color-text);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.tv-memory-meta {
		font-size: 0.9375rem;
		color: var(--color-text-soft);
	}
	.tv-memory-another {
		flex-shrink: 0;
		align-self: center;
		padding: 10px 18px;
		font-size: 1rem;
		color: var(--color-text);
		background: var(--color-surface);
		border: 2px solid var(--color-border);
		border-radius: 999px;
	}
	.tv-memory-another:focus {
		outline: 4px solid var(--color-accent);
		outline-offset: 2px;
	}
</style>
