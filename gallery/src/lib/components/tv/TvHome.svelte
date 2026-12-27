<script lang="ts">
	import { getContext, onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import type { Video } from '$lib/types';
	import { SITE_NAME } from '$lib/config';
	import { groupByYear } from '$lib/tv-groups';
	import { buildTvRows } from '$lib/tv-rows';
	import type { View } from '$lib/view';
	import { voiceWords, matchesVoice } from '$lib/voice-search';
	import TvCard from './TvCard.svelte';
	import TvRow from './TvRow.svelte';
	import TvYearStrip from './TvYearStrip.svelte';
	import TvMemory from './TvMemory.svelte';

	type VideoStore = { loading: boolean; error: string };

	let {
		videos,
		query = '',
		view = 'date',
		onview = () => {}
	}: { videos: Video[]; query?: string; view?: View; onview?: (view: View) => void } = $props();

	const store = getContext<VideoStore>('videoStore');

	const words = $derived(query.trim() ? voiceWords(query) : []);
	const shown = $derived.by(() => {
		if (!words.length) return videos;
		return videos.filter((v) => matchesVoice(v, words));
	});
	const groups = $derived(groupByYear(shown));
	const columns = 4;

	const byCollection = $derived(view === 'collection');
	const rows = $derived(byCollection ? buildTvRows(videos, words) : { kinds: [], loose: [] });
	const looseVideos = $derived(groupByYear(rows.loose).flatMap((g) => g.videos));
	const rowCount = $derived(rows.kinds.reduce((n, k) => n + k.rows.length, 0));

	const rowEntry = (index: number) => `[data-row="${index}"] [data-entry] .tv-card`;
	const LOOSE = 'none';
	const looseFirst = `#tv-year-${LOOSE} + .tv-grid .tv-card:first-child`;

	// What the strip on the left lists, and where Right goes from each.
	const items = $derived(
		byCollection
			? [
					...rows.kinds.map((k) => ({ id: k.kind, label: k.short, first: rowEntry(k.rows[0].index) })),
					...(looseVideos.length ? [{ id: LOOSE, label: 'Others', first: looseFirst }] : [])
				]
			: groups.map((g) => ({
					id: String(g.year),
					label: String(g.year),
					first: `#tv-year-${g.year} + .tv-grid .tv-card:first-child`
				}))
	);

	let hasVoice = $state(false);

	onMount(() => {
		hasVoice = typeof window.HirtTV?.voiceSearch === 'function';
		window.__tvVoiceResult = (text: string) => {
			goto(`${base}/?q=${encodeURIComponent(text)}`);
		};
		return () => {
			delete window.__tvVoiceResult;
		};
	});

	let scroller = $state<HTMLElement>();
	let current = $state<string | null>(null);

	function headingOffset(id: string): number | null {
		const heading = scroller?.querySelector<HTMLElement>(`#tv-year-${id}`);
		if (!heading || !scroller) return null;
		return heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
	}

	function scrollToItem(id: string) {
		// The first one goes back to the very top, so "Remember this?" shows.
		if (scroller && id === items[0]?.id) {
			scroller.scrollTo({ top: 0 });
			current = id;
			return;
		}
		const offset = headingOffset(id);
		if (offset === null || !scroller) return;
		scroller.scrollTo({ top: scroller.scrollTop + offset - 8 });
		current = id;
	}

	function updateCurrent() {
		if (byCollection) {
			// Rows are brought to the middle of the screen, so go by the highlight.
			const at = document.activeElement;
			const kind =
				at?.closest<HTMLElement>('[data-kind]')?.dataset.kind ??
				at?.closest<HTMLElement>('button.tv-year')?.dataset.year;
			if (kind) {
				current = kind;
				return;
			}
		}
		// The current one is the last one whose heading has reached the top.
		let found: string | null = items[0]?.id ?? null;
		for (const item of items) {
			const offset = headingOffset(item.id);
			if (offset !== null && offset <= 40) found = item.id;
		}
		current = found;
	}

	$effect(() => {
		items;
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
		{:else if query.trim() && shown.length === 0}
			<div class="tv-message">
				<h1 class="tv-results">No videos found for “{query}”</h1>
			</div>
		{:else}
			<TvYearStrip
				{items}
				label={byCollection ? 'Collections' : 'Years'}
				{current}
				{view}
				{onview}
				onfocusitem={scrollToItem}
				onsearch={hasVoice ? () => window.HirtTV?.voiceSearch() : undefined}
			/>
			<div class="tv-scroll" bind:this={scroller} onscroll={updateCurrent} onfocusin={updateCurrent}>
				{#if query.trim()}
					<h1 class="tv-results">Results for “{query}”</h1>
				{:else}
					<TvMemory {videos} left="button.tv-year" down={items[0]?.first} />
				{/if}
				{#if byCollection}
					{#each rows.kinds as kind (kind.kind)}
						<div data-kind={kind.kind}>
							<h2 class="tv-year-heading" id="tv-year-{kind.kind}">{kind.label}</h2>
							{#each kind.rows as row (row.id)}
								<TvRow
									{row}
									place="{row.id}|{query}"
									left={`button.tv-year[data-year="${kind.kind}"]`}
									up={row.index > 0 ? rowEntry(row.index - 1) : query.trim() ? undefined : '.tv-memory-main'}
									down={row.index + 1 < rowCount
										? rowEntry(row.index + 1)
										: looseVideos.length
											? looseFirst
											: rowEntry(row.index)}
								/>
							{/each}
						</div>
					{/each}
					{#if looseVideos.length}
						<div data-kind={LOOSE}>
							<h2 class="tv-year-heading" id="tv-year-{LOOSE}">
								{query.trim() ? 'More videos' : 'Not in a collection'}
							</h2>
							<div class="tv-grid">
								{#each looseVideos as video, i (video.id)}
									<TvCard
										{video}
										left={i % columns === 0 ? `button.tv-year[data-year="${LOOSE}"]` : undefined}
										up={i < columns && rowCount ? rowEntry(rowCount - 1) : undefined}
									/>
								{/each}
							</div>
						</div>
					{/if}
				{:else}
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
				{/if}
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
	.tv-results {
		font-family: var(--font-heading);
		font-size: 1.5rem;
		font-weight: 600;
		margin: 8px 0 0 8px;
		color: var(--color-text-soft);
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
		/* room for the focus highlight (outline + glow + scale) to show
		   on the first row and the first and last columns */
		padding: 20px 24px 0 24px;
		/* keep the same room when a focused card is scrolled to an edge */
		scroll-padding: 20px 24px;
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
