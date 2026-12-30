<script lang="ts">
	import { untrack } from 'svelte';
	import { rowPlaces, type TvRow } from '$lib/tv-rows';
	import TvCard from './TvCard.svelte';

	// A collection as one line of cards. The remote's arrows only find things
	// that are on the screen, so each card says where they go, and the row
	// always shows a piece of the cards beside the highlighted one.
	let {
		row,
		place,
		left,
		up,
		down
	}: {
		row: TvRow;
		/** The row's key in `rowPlaces`. */
		place: string;
		/** Where Left goes from the first card. */
		left: string;
		up?: string;
		down?: string;
	} = $props();

	const STEP = 8;
	const PEEK = 60;

	const kept = untrack(() => rowPlaces.get(place));
	let at = $state(kept?.at ?? 0);
	let limit = $state(kept?.shown ?? STEP);
	let strip = $state<HTMLDivElement>();

	const shown = $derived(row.videos.slice(0, limit));
	// Where Up and Down enter the row: the card it was left at.
	const entry = $derived(Math.min(at, shown.length - 1));
	const card = (i: number) => `[data-row="${row.index}"] [data-i="${i}"] .tv-card`;

	function bringIn(item: HTMLElement) {
		if (!strip) return;
		const start = item.offsetLeft;
		const end = start + item.offsetWidth;
		if (start - PEEK < strip.scrollLeft) strip.scrollLeft = start - PEEK;
		else if (end + PEEK > strip.scrollLeft + strip.clientWidth) {
			strip.scrollLeft = end + PEEK - strip.clientWidth;
		}
	}

	function onfocusin(e: FocusEvent) {
		const item = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
		if (!item) return;
		at = Number(item.dataset.i);
		// Add the next cards before the end is in sight.
		if (at >= limit - 4 && limit < row.videos.length) limit += STEP;
		rowPlaces.set(place, { at, shown: limit });
		// At once, not gliding: the next key press looks for the cards here.
		bringIn(item);
	}

	$effect(() => {
		const item = strip?.querySelector<HTMLElement>(`[data-i="${untrack(() => entry)}"]`);
		if (item) bringIn(item);
	});
</script>

<section class="tv-row" aria-label={row.title}>
	<h3 class="tv-row-title">
		{row.title}
		<span>{row.videos.length} video{row.videos.length === 1 ? '' : 's'}</span>
	</h3>
	<div class="tv-row-cards" data-row={row.index} bind:this={strip} {onfocusin}>
		{#each shown as video, i (video.id)}
			<div class="tv-row-item" data-i={i} data-entry={i === entry ? '' : undefined}>
				<TvCard
					{video}
					left={i === 0 ? left : card(i - 1)}
					right={card(Math.min(i + 1, shown.length - 1))}
					{up}
					{down}
				/>
			</div>
		{/each}
	</div>
</section>

<style>
	.tv-row-title {
		margin: 12px 0 0 8px;
		font-family: var(--font-heading);
		font-size: 1.25rem;
		font-weight: 600;
		line-height: 1.3;
	}
	.tv-row-title span {
		margin-left: 10px;
		font-family: var(--font-body);
		font-size: 0.875rem;
		font-weight: 400;
		color: var(--color-text-soft);
	}
	.tv-row-cards {
		position: relative;
		display: flex;
		gap: 16px;
		overflow-x: auto;
		scrollbar-width: none;
		/* Up to the edges of the scroller, with room for the highlight. */
		margin: 0 -24px;
		padding: 14px 24px 16px;
	}
	.tv-row-cards::-webkit-scrollbar {
		display: none;
	}
	.tv-row-item {
		/* Four, and a piece of the fifth. */
		flex: 0 0 calc((100% - 48px - 64px) / 4.25);
		min-width: 0;
	}
</style>
