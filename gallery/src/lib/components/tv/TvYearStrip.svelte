<script lang="ts">
	let {
		years,
		current,
		onfocusyear,
		onsearch
	}: {
		years: number[];
		current: number | null;
		onfocusyear: (year: number) => void;
		/** Voice search, when the TV app offers it. */
		onsearch?: () => void;
	} = $props();

	// When focus arrives from a card, Right should return to that card.
	let returnTo = $state<Record<number, string>>({});

	function rightTarget(year: number): string {
		const id = returnTo[year];
		return id
			? `.tv-card[data-id="${CSS.escape(id)}"]`
			: `#tv-year-${year} + .tv-grid .tv-card:first-child`;
	}

	function onfocus(e: FocusEvent, year: number) {
		const card = (e.relatedTarget as Element | null)?.closest?.('.tv-card');
		if (card) {
			returnTo[year] = card.getAttribute('data-id') ?? '';
			return;
		}
		delete returnTo[year];
		onfocusyear(year);
	}
</script>

<nav class="tv-strip" aria-label="Years">
	{#if onsearch}
		<button class="tv-search" type="button" onclick={onsearch}>
			<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
				<path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z" />
			</svg>
			Search
		</button>
	{/if}
	{#each years as year (year)}
		<button
			class="tv-year"
			data-year={year}
			data-tv-right={rightTarget(year)}
			aria-current={current === year ? 'true' : undefined}
			onfocus={(e) => onfocus(e, year)}
			onclick={() => onfocusyear(year)}
		>
			{year}
		</button>
	{/each}
</nav>

<style>
	.tv-strip {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 16px 12px;
		width: 128px;
		flex-shrink: 0;
		overflow-y: auto;
	}
	.tv-search {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		margin-bottom: 8px;
		padding: 10px 8px;
		font-size: 1.125rem;
		font-weight: 600;
		color: var(--color-text);
		background: var(--color-surface);
		border: 2px solid var(--color-border);
		border-radius: 999px;
		outline: none;
	}
	.tv-search svg {
		width: 22px;
		height: 22px;
		flex-shrink: 0;
	}
	.tv-search:focus {
		background: var(--color-accent);
		border-color: var(--color-accent);
		color: #fff;
		outline: 4px solid var(--color-text);
		outline-offset: -2px;
	}
	.tv-year {
		font-family: var(--font-heading);
		font-size: 1.5rem;
		padding: 10px 12px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text-soft);
		text-align: center;
		outline: none;
	}
	.tv-year[aria-current='true'] {
		color: var(--color-accent);
		font-weight: 700;
		border-left: 4px solid var(--color-accent);
	}
	.tv-year:focus {
		background: var(--color-accent);
		color: #fff;
		outline: 4px solid var(--color-text);
		outline-offset: -2px;
	}
</style>
