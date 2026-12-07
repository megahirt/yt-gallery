<script lang="ts">
	import { getContext } from 'svelte';
	import type { Video } from '$lib/types';
	import { SITE_NAME } from '$lib/config';
	import { groupByYear } from '$lib/tv-groups';
	import TvCard from './TvCard.svelte';
	import TvYearStrip from './TvYearStrip.svelte';

	type VideoStore = { loading: boolean; error: string };

	// `query` is used by the search task; for now it only narrows nothing.
	let { videos, query = '' }: { videos: Video[]; query?: string } = $props();

	const store = getContext<VideoStore>('videoStore');

	const groups = $derived(groupByYear(videos));
	const columns = 4;

	let scroller = $state<HTMLElement>();
	let current = $state<number | null>(null);

	function headingOffset(year: number): number | null {
		const heading = scroller?.querySelector<HTMLElement>(`#tv-year-${year}`);
		if (!heading || !scroller) return null;
		return heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
	}

	function scrollToYear(year: number) {
		const offset = headingOffset(year);
		if (offset === null || !scroller) return;
		scroller.scrollTo({ top: scroller.scrollTop + offset - 8 });
		current = year;
	}

	function updateCurrent() {
		// The current year is the last one whose heading has reached the top.
		let found: number | null = groups[0]?.year ?? null;
		for (const g of groups) {
			const offset = headingOffset(g.year);
			if (offset !== null && offset <= 40) found = g.year;
		}
		current = found;
	}

	$effect(() => {
		groups;
		updateCurrent();
	});
</script>

<div class="tv-home">
	<header class="tv-top">
		<span class="tv-site">{SITE_NAME}</span>
	</header>
	<div class="tv-body">
		{#if store.loading}
			<p class="tv-message">Loading videos...</p>
		{:else if store.error}
			<p class="tv-message tv-error">{store.error}</p>
		{:else if videos.length === 0}
			<p class="tv-message">No videos found.</p>
		{:else}
			<TvYearStrip years={groups.map((g) => g.year)} {current} onfocusyear={scrollToYear} />
			<div class="tv-scroll" bind:this={scroller} onscroll={updateCurrent}>
				{#each groups as group (group.year)}
					<h2 class="tv-year-heading" id="tv-year-{group.year}">{group.year}</h2>
					<div class="tv-grid">
						{#each group.videos as video, i (video.id)}
							<TvCard
								{video}
								left={i % columns === 0 ? `button.tv-year[data-year="${group.year}"]` : undefined}
							/>
						{/each}
					</div>
				{/each}
			</div>
		{/if}
	</div>
</div>

<style>
	.tv-home {
		display: flex;
		flex-direction: column;
		height: 100vh;
		background: var(--color-bg);
		color: var(--color-text);
		overflow: hidden;
	}
	.tv-top {
		padding: 16px 32px 8px;
		flex-shrink: 0;
	}
	.tv-site {
		font-family: var(--font-heading);
		font-size: 2rem;
		font-weight: 600;
	}
	.tv-body {
		display: flex;
		flex: 1;
		min-height: 0;
	}
	.tv-scroll {
		flex: 1;
		min-width: 0;
		overflow-y: auto;
		padding: 0 32px 0 8px;
		/* room to bring the last year to the top */
		padding-bottom: 70vh;
	}
	.tv-year-heading {
		font-family: var(--font-heading);
		font-size: 2rem;
		margin: 16px 0 8px 8px;
		color: var(--color-text-soft);
		scroll-margin-top: 8px;
	}
	.tv-grid {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 16px;
	}
	.tv-message {
		margin: 64px auto;
		font-size: 1.5rem;
		color: var(--color-text-soft);
	}
	.tv-error {
		color: var(--color-accent);
	}
</style>
