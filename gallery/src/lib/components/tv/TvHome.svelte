<script lang="ts">
	import { getContext, onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import type { Video } from '$lib/types';
	import { SITE_NAME, VERSION } from '$lib/config';
	import { groupByYear } from '$lib/tv-groups';
	import { createGlide } from '$lib/tv-glide';
	import { clearQueue } from '$lib/tv-remote.svelte';
	import { buildTvRows } from '$lib/tv-rows';
	import type { View } from '$lib/view';
	import { voiceWords, matchesVoice } from '$lib/voice-search';
	import TvCard from './TvCard.svelte';
	import TvRow from './TvRow.svelte';
	import TvYearStrip from './TvYearStrip.svelte';
	import TvMemory from './TvMemory.svelte';
	import TvPhone from './TvPhone.svelte';

	type VideoStore = { loading: boolean; error: string };

	let {
		videos,
		query = '',
		view = 'collection',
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

	const cardOf = (video?: Video) => video && `.tv-card[data-id="${CSS.escape(video.id)}"]`;

	// Where the arrows go from card `i` of a grid, `before` and `after` being the
	// grids around it. Said here, so the TV app doesn't have to compare every card
	// on the page at each press, which is slow when a button is held down.
	function around(list: Video[], i: number, before?: Video[], after?: Video[]) {
		const column = i % columns;
		const lastRow = (l: Video[]) => Math.floor((l.length - 1) / columns) * columns;
		const at = (l: Video[], n: number) => cardOf(l[Math.min(n, l.length - 1)]);
		return {
			left: column > 0 ? at(list, i - 1) : undefined,
			right: column < columns - 1 ? at(list, i + 1) : at(list, i),
			up: i >= columns ? at(list, i - columns) : before && at(before, lastRow(before) + column),
			down: i < lastRow(list) ? at(list, i + columns) : after ? at(after, column) : at(list, i)
		};
	}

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

	/** Above the first videos. */
	const top = $derived(query.trim() ? '.tv-clear' : '.tv-memory-main');

	let hasVoice = $state(false);
	let linking = $state(false);

	onMount(() => {
		clearQueue();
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

	const glide = $derived(scroller && createGlide(scroller));
	$effect(() => () => glide?.stop());

	// The TV app highlights something and then asks the browser to scroll it to
	// the middle, smoothly; see tv-glide.ts for why that is done here instead.
	function onfocusin(e: FocusEvent) {
		const item = e.target as HTMLElement;
		item.scrollIntoView = () => glide?.toMiddle(item);
		updateCurrent();
	}

	function headingOffset(id: string): number | null {
		const heading = scroller?.querySelector<HTMLElement>(`#tv-year-${id}`);
		if (!heading || !scroller) return null;
		return heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
	}

	function scrollToItem(id: string) {
		glide?.stop();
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

{#snippet results(text: string)}
	<div class="tv-results">
		<h1>{text} “{query}”</h1>
		<button
			class="tv-clear"
			type="button"
			data-tv-left={items.length ? 'button.tv-year' : undefined}
			data-tv-down={items[0]?.first}
			onclick={() => goto(`${base}/`, { replaceState: true })}
		>
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true">
				<path d="M6 6l12 12M18 6L6 18" />
			</svg>
			Clear search
		</button>
	</div>
{/snippet}

<div class="tv-home">
	<header class="tv-top">
		<span class="tv-site">{SITE_NAME}</span>
		<span class="tv-version">{VERSION}</span>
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
				{@render results('No videos found for')}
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
				onphone={() => (linking = true)}
			/>
			<div class="tv-scroll" bind:this={scroller} onscroll={updateCurrent} {onfocusin}>
				{#if query.trim()}
					{@render results('Results for')}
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
									up={row.index > 0 ? rowEntry(row.index - 1) : top}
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
									{@const to = around(looseVideos, i)}
									<TvCard
										{video}
										{...to}
										left={to.left ?? `button.tv-year[data-year="${LOOSE}"]`}
										up={to.up ?? (rowCount ? rowEntry(rowCount - 1) : top)}
									/>
								{/each}
							</div>
						</div>
					{/if}
				{:else}
					{#each groups as group, g (group.year)}
						<h2 class="tv-year-heading" id="tv-year-{group.year}">{group.year}</h2>
						<div class="tv-grid">
							{#each group.videos as video, i (video.id)}
								{@const to = around(group.videos, i, groups[g - 1]?.videos, groups[g + 1]?.videos)}
								<TvCard
									{video}
									{...to}
									left={to.left ?? `button.tv-year[data-year="${group.year}"]`}
									up={to.up ?? (top)}
								/>
							{/each}
						</div>
					{/each}
				{/if}
			</div>
		{/if}
	</div>
</div>

{#if linking}
	<TvPhone onclose={() => (linking = false)} />
{/if}

<style>
	.tv-home {
		display: flex;
		flex-direction: column;
		height: calc(100vh - var(--tv-bar));
		margin-top: var(--tv-bar);
		background: var(--color-bg);
		color: var(--color-text);
		overflow: hidden;
	}
	.tv-top {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		padding: 14px 24px 4px;
		flex-shrink: 0;
	}
	.tv-results {
		display: flex;
		align-items: center;
		gap: 20px;
		font-family: var(--font-heading);
		font-size: 1.5rem;
		font-weight: 600;
		margin: 8px 0 0 8px;
		color: var(--color-text-soft);
	}
	.tv-results h1 {
		font-size: inherit;
	}
	.tv-clear {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-shrink: 0;
		padding: 8px 18px;
		font-family: var(--font-body);
		font-size: 1rem;
		color: var(--color-text);
		background: var(--color-surface);
		border: 2px solid var(--color-border);
		border-radius: 999px;
		outline: none;
	}
	.tv-clear svg {
		width: 18px;
		height: 18px;
	}
	.tv-clear:focus {
		background: var(--color-accent);
		border-color: var(--color-accent);
		color: #fff;
	}
	.tv-site {
		font-family: var(--font-heading);
		font-size: 1.5rem;
		font-weight: 600;
	}
	.tv-version {
		font-size: 0.875rem;
		color: var(--color-text-soft);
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
		font-size: 1.5rem;
		margin: 14px 0 6px 8px;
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
