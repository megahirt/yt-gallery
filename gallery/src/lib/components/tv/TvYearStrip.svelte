<script lang="ts">
	let {
		years,
		current,
		onfocusyear
	}: { years: number[]; current: number | null; onfocusyear: (year: number) => void } = $props();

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
