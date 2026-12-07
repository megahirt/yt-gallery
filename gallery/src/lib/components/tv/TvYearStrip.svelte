<script lang="ts">
	let {
		years,
		current,
		onfocusyear
	}: { years: number[]; current: number | null; onfocusyear: (year: number) => void } = $props();
</script>

<nav class="tv-strip" aria-label="Years">
	{#each years as year (year)}
		<button
			class="tv-year"
			data-year={year}
			data-tv-right={`#tv-year-${year} + .tv-grid .tv-card:first-child`}
			aria-current={current === year ? 'true' : undefined}
			onfocus={() => onfocusyear(year)}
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
