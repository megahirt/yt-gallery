<script lang="ts">
	import type { Video } from '$lib/types';
	import { yearRange, type Collection } from '$lib/collections';
	import VideoCard from './VideoCard.svelte';

	// One collection on the home page's "By collection" view: a row of its
	// first videos that scrolls sideways, and a way to open all of it.
	let {
		collection,
		videos,
		large = false,
		onopen
	}: {
		collection: Collection;
		/** The ones to show: all of the collection's, or those a search found. */
		videos: Video[];
		large?: boolean;
		onopen: () => void;
	} = $props();

	const MOST = 12;

	let strip = $state<HTMLDivElement>();
	let atStart = $state(true);
	let atEnd = $state(true);

	const shown = $derived(videos.slice(0, MOST));

	const years = $derived(yearRange(collection.years));
	const count = $derived(`${collection.videos.length} video${collection.videos.length === 1 ? '' : 's'}`);

	function measure() {
		if (!strip) return;
		atStart = strip.scrollLeft < 4;
		atEnd = strip.scrollLeft + strip.clientWidth > strip.scrollWidth - 4;
	}

	function move(direction: 1 | -1) {
		strip?.scrollBy({ left: direction * strip.clientWidth * 0.85, behavior: 'smooth' });
	}

	$effect(() => {
		shown;
		large;
		if (!strip) return;
		const observer = new ResizeObserver(measure);
		observer.observe(strip);
		return () => observer.disconnect();
	});
</script>

<section class="row" aria-label={collection.title}>
	<div class="head">
		<h3><button type="button" class="title" onclick={onopen}>{collection.title}</button></h3>
		<!-- "Gatlinburg 2022" needs no second 2022. -->
		<span class="facts">{collection.title.includes(years) ? count : `${years} · ${count}`}</span>
		<button type="button" class="all" onclick={onopen} aria-label="See all of {collection.title}">See all</button>
	</div>
	<div class="frame">
		<div class="strip" class:large bind:this={strip} onscroll={measure}>
			{#each shown as video (video.id)}
				<div class="item"><VideoCard {video} density="medium" /></div>
			{/each}
			{#if videos.length > MOST}
				<button type="button" class="item more" onclick={onopen}>
					{videos.length - MOST} more
				</button>
			{/if}
		</div>
		{#if !atStart}
			<button type="button" class="arrow left" onclick={() => move(-1)} aria-label="Scroll {collection.title} back">‹</button>
		{/if}
		{#if !atEnd}
			<button type="button" class="arrow right" onclick={() => move(1)} aria-label="Scroll {collection.title} on">›</button>
		{/if}
	</div>
</section>

<style>
	.row {
		margin-bottom: 28px;
	}
	.head {
		display: flex;
		align-items: baseline;
		gap: 4px 10px;
		margin-bottom: 8px;
	}
	h3 {
		min-width: 0;
	}
	.title {
		text-align: left;
		font-family: var(--font-heading);
		font-size: 1.05rem;
		font-weight: 600;
		line-height: 1.3;
		color: var(--color-text);
	}
	.title:hover {
		color: var(--color-accent);
	}
	.facts {
		flex: none;
		font-size: var(--text-small);
		color: var(--color-text-soft);
	}
	.all {
		flex: none;
		margin-left: auto;
		padding: 4px 0 4px 8px;
		font-size: var(--text-small);
		font-weight: 500;
		color: var(--color-accent);
	}
	.all:hover {
		text-decoration: underline;
	}
	.frame {
		position: relative;
	}
	.strip {
		--card: 210px;
		display: flex;
		gap: 12px;
		overflow-x: auto;
		/* Room for the cards' shadow and lift, which scrolling would cut off. */
		margin: 0 -16px;
		padding: 4px 16px 10px;
		scroll-padding: 0 16px;
		scroll-snap-type: x proximity;
		scrollbar-width: none;
	}
	.strip::-webkit-scrollbar {
		display: none;
	}
	.strip.large {
		--card: 320px;
	}
	.item {
		flex: none;
		width: var(--card);
		scroll-snap-align: start;
	}
	.more {
		align-self: flex-start;
		aspect-ratio: 16 / 9;
		border-radius: var(--radius);
		background: var(--color-surface-alt);
		color: var(--color-accent);
		font-size: var(--text-small);
		font-weight: 600;
	}
	.arrow {
		position: absolute;
		top: calc(4px + 59px);
		width: 38px;
		height: 38px;
		margin-top: -19px;
		border-radius: 999px;
		background: var(--color-surface);
		box-shadow: var(--shadow-lift);
		color: var(--color-text);
		font-size: 24px;
		line-height: 1;
		padding-bottom: 4px;
	}
	.left {
		left: -8px;
	}
	.right {
		right: -8px;
	}
	.large ~ .arrow {
		top: calc(4px + 90px);
	}
	/* Fingers swipe the row instead. */
	@media (hover: none) {
		.arrow {
			display: none;
		}
	}
	@media (max-width: 639px) {
		.head {
			row-gap: 0;
			flex-wrap: wrap;
		}
		h3 {
			flex: 1 1 0;
		}
		.facts {
			order: 3;
			flex-basis: 100%;
			line-height: 1.3;
		}
		.strip {
			--card: 42vw;
		}
		.strip.large {
			--card: 78vw;
		}
	}
</style>
