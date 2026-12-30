<script lang="ts">
	import type { View } from '$lib/view';

	// The list down the left side: the years, or the kinds of collection.
	let {
		items,
		label,
		current,
		view,
		onview,
		onfocusitem,
		onsearch,
		onphone
	}: {
		/** `first`: selector of its first card. */
		items: { id: string; label: string; first: string }[];
		label: string;
		current: string | null;
		view: View;
		onview: (view: View) => void;
		onfocusitem: (id: string) => void;
		/** Voice search, when the TV app offers it. */
		onsearch?: () => void;
		/** Shows the code to link a phone. */
		onphone: () => void;
	} = $props();

	const VIEWS: { id: View; label: string }[] = [
		{ id: 'collection', label: 'By collection' },
		{ id: 'date', label: 'By date' }
	];

	// When focus arrives from a card, Right should return to that card.
	let returnTo = $state<Record<string, string>>({});

	function onfocus(e: FocusEvent, id: string) {
		const card = (e.relatedTarget as Element | null)?.closest?.('.tv-card');
		if (card) {
			const row = card.closest<HTMLElement>('[data-row]');
			returnTo[id] = row
				? `[data-row="${row.dataset.row}"] [data-entry] .tv-card`
				: `.tv-card[data-id="${CSS.escape(card.getAttribute('data-id') ?? '')}"]`;
			return;
		}
		delete returnTo[id];
		onfocusitem(id);
	}
</script>

<nav class="tv-strip" aria-label={label}>
	{#if onsearch}
		<button class="tv-search" type="button" onclick={onsearch}>
			<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
				<path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z" />
			</svg>
			Search
		</button>
	{/if}
	<button class="tv-search tv-link" type="button" onclick={onphone}>
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
			<rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18.5h2" />
		</svg>
		Phone
	</button>
	<div class="tv-views" role="group" aria-label="Show the videos">
		{#each VIEWS as v (v.id)}
			<button class="tv-view" type="button" aria-pressed={view === v.id} onclick={() => onview(v.id)}>
				{v.label}
			</button>
		{/each}
	</div>
	{#each items as item (item.id)}
		<button
			class="tv-year"
			class:tv-kind={view === 'collection'}
			data-year={item.id}
			data-tv-right={returnTo[item.id] ?? item.first}
			aria-current={current === item.id ? 'true' : undefined}
			onfocus={(e) => onfocus(e, item.id)}
			onclick={() => onfocusitem(item.id)}
		>
			{item.label}
		</button>
	{/each}
</nav>

<style>
	.tv-strip {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 12px;
		width: 172px;
		flex-shrink: 0;
		overflow-y: auto;
	}
	.tv-search {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		margin-bottom: 8px;
		padding: 8px;
		font-size: 1rem;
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
	.tv-views {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-bottom: 8px;
		padding-bottom: 14px;
		border-bottom: 2px solid var(--color-border);
	}
	.tv-view {
		padding: 9px 6px;
		font-size: 1rem;
		font-weight: 600;
		white-space: nowrap;
		color: var(--color-text-soft);
		background: transparent;
		border: 2px solid transparent;
		border-radius: 999px;
		outline: none;
	}
	.tv-view[aria-pressed='true'] {
		color: var(--color-accent);
		background: var(--color-surface);
		border-color: var(--color-accent);
	}
	.tv-view:focus {
		background: var(--color-accent);
		color: #fff;
		outline: 4px solid var(--color-text);
		outline-offset: -2px;
	}
	.tv-year {
		font-family: var(--font-heading);
		font-size: 1.25rem;
		padding: 8px 12px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text-soft);
		text-align: center;
		outline: none;
	}
	.tv-kind {
		font-size: 1.125rem;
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
