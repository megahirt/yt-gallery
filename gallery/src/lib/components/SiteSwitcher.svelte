<script lang="ts">
	import { videoStore } from '$lib/stores/videos.svelte';
	import type { Site } from '$lib/sites';

	// On the main site: chooses which site's videos are shown. Hidden on the
	// self-contained sites and without a site list (as in local development).
	let { onswitch }: { onswitch?: () => void } = $props();

	let menu = $state<HTMLDetailsElement>();

	const sites = $derived(videoStore.sites);
	const current = $derived(videoStore.chosenSite ?? sites[0]);

	function close() {
		if (menu) menu.open = false;
		menu?.querySelector('summary')?.focus();
	}

	function choose(site: Site) {
		close();
		if (site.id === current?.id) return;
		onswitch?.();
		void videoStore.showSite(site);
	}

	function closeOnEscape(event: KeyboardEvent) {
		if (event.key === 'Escape' && menu?.open) close();
	}

	function closeOnClickOutside(event: MouseEvent) {
		if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
	}
</script>

<svelte:window onkeydown={closeOnEscape} onclick={closeOnClickOutside} />

{#if sites.length > 1}
	<details class="switcher" bind:this={menu}>
		<summary>
			<span class="label">{current?.label}</span>
			<svg class="chevron" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
				<path stroke-linecap="round" stroke-linejoin="round" d="M6 12l4-4 4 4" />
			</svg>
		</summary>
		<nav aria-label="Switch site">
			{#each sites as site (site.id)}
				<button
					type="button"
					class="site"
					class:current={site.id === current?.id}
					aria-current={site.id === current?.id ? 'true' : undefined}
					onclick={() => choose(site)}
				>
					<span>{site.label}</span>
					<span class="count">{site.count}</span>
				</button>
			{/each}
		</nav>
	</details>
{/if}

<style>
	.switcher {
		position: relative;
	}

	summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 9px 12px;
		border-radius: var(--radius-sm);
		background: var(--color-surface-alt);
		color: var(--color-text);
		font-size: var(--text-small);
		font-weight: 600;
		cursor: pointer;
		list-style: none;
	}
	summary::-webkit-details-marker {
		display: none;
	}

	.chevron {
		width: 16px;
		height: 16px;
		flex: none;
		transition: transform var(--transition-fast);
	}
	.switcher[open] .chevron {
		transform: rotate(180deg);
	}

	/* Opens upwards: the switcher sits at the bottom of the sidebar. */
	nav {
		position: absolute;
		right: 0;
		bottom: calc(100% + 6px);
		left: 0;
		padding: 4px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		box-shadow: 0 6px 20px rgb(0 0 0 / 0.14);
	}

	.site {
		display: flex;
		width: 100%;
		align-items: center;
		justify-content: space-between;
		text-align: left;
		padding: 9px 10px;
		border-radius: calc(var(--radius-sm) - 2px);
		font-size: var(--text-small);
		line-height: 1.3;
		color: var(--color-text);
	}
	.site:hover {
		background: var(--color-surface-alt);
	}

	.count {
		font-size: 11px;
		font-weight: 400;
		color: var(--color-accent-soft);
	}

	.current {
		font-weight: 600;
		color: var(--color-accent);
	}
</style>
