<script lang="ts">
	import { getContext } from 'svelte';
	import { base } from '$app/paths';
	import { SITE_NAME } from '$lib/config';
	import type { Video } from '$lib/types';
	import { buildCollections, groupByKind, yearRange, type Collection } from '$lib/collections';

	type VideoStore = { videos: Video[]; loading: boolean; error: string };
	const store = getContext<VideoStore>('videoStore');

	let filter = $state('');

	const groups = $derived.by(() => {
		const q = filter.trim().toLowerCase();
		const all = buildCollections(store.videos).filter(
			(c) => !q || c.title.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)
		);
		return groupByKind(all);
	});

	const total = $derived(groups.reduce((n, g) => n + g.collections.length, 0));

	function cover(c: Collection): string | null {
		const t = c.cover.thumbnails.standard ?? c.cover.thumbnails.high;
		return t?.url ?? null;
	}

	function href(c: Collection): string {
		return `${base}/?collection=${encodeURIComponent(c.title)}`;
	}
</script>

<svelte:head>
	<title>Collections · {SITE_NAME}</title>
</svelte:head>

<div class="page">
	<header class="head">
		<a class="back" href="{base}/">← All videos</a>
		<h1>Collections</h1>
		<p class="sub">{total} collections: trips, series, the kids growing up, holidays and more.</p>
		<input class="filter" type="search" placeholder="Find a collection…" bind:value={filter} aria-label="Find a collection" />
	</header>

	{#if store.loading}
		<p class="note">Loading…</p>
	{:else if total === 0}
		<p class="note">No collections found.</p>
	{:else}
		{#each groups as group (group.kind)}
			<section class="group" id={group.kind}>
				<h2>{group.label} <span class="count">{group.collections.length}</span></h2>
				<div class="cards">
					{#each group.collections as c (c.id)}
						<a class="card" href={href(c)}>
							<div class="thumb">
								{#if cover(c)}
									<img src={cover(c)} alt="" loading="lazy" />
								{/if}
								<span class="badge">{c.videos.length} video{c.videos.length === 1 ? '' : 's'}</span>
							</div>
							<div class="body">
								<h3>{c.title}</h3>
								<p class="years">{yearRange(c.years)}</p>
								{#if c.description}
									<p class="desc">{c.description}</p>
								{/if}
							</div>
						</a>
					{/each}
				</div>
			</section>
		{/each}
	{/if}
</div>

<style>
	.page {
		min-height: 100vh;
		background: var(--color-bg);
		padding: var(--space-4);
		max-width: 1400px;
		margin: 0 auto;
	}
	.head {
		margin-bottom: var(--space-4);
	}
	.back {
		font-size: var(--text-small);
		color: var(--color-accent);
	}
	h1 {
		font-family: var(--font-heading);
		font-size: var(--text-h2);
		color: var(--color-text);
		margin: var(--space-2) 0 var(--space-1);
	}
	.sub,
	.note {
		color: var(--color-text-soft);
		font-size: var(--text-small);
	}
	.filter {
		margin-top: var(--space-3);
		width: 100%;
		max-width: 360px;
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		padding: 8px 12px;
		font-size: var(--text-small);
		color: var(--color-text);
	}
	.group {
		margin-bottom: var(--space-5);
	}
	h2 {
		font-family: var(--font-heading);
		font-size: var(--text-h3);
		color: var(--color-text);
		margin-bottom: var(--space-3);
	}
	h2 .count {
		font-size: var(--text-small);
		color: var(--color-accent-soft);
		font-weight: 400;
	}
	.cards {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
		gap: var(--space-3);
	}
	.card {
		display: block;
		background: var(--color-surface);
		border-radius: var(--radius);
		overflow: hidden;
		box-shadow: var(--shadow-soft);
		transition: box-shadow var(--transition-fast), transform var(--transition-fast);
		color: inherit;
		text-decoration: none;
	}
	.card:hover,
	.card:focus-visible {
		box-shadow: var(--shadow-lift);
		transform: translateY(-2px);
	}
	.thumb {
		position: relative;
		aspect-ratio: 16 / 9;
		background: var(--color-surface-alt);
	}
	.thumb img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.badge {
		position: absolute;
		right: 8px;
		bottom: 8px;
		background: rgba(47, 42, 38, 0.8);
		color: #fff;
		font-size: 11px;
		padding: 2px 8px;
		border-radius: 999px;
	}
	.body {
		padding: 10px 12px 12px;
	}
	h3 {
		font-size: 0.95rem;
		font-weight: 600;
		color: var(--color-text);
		line-height: 1.3;
	}
	.years {
		font-size: 11px;
		color: var(--color-accent);
		margin-top: 2px;
	}
	.desc {
		font-size: var(--text-small);
		color: var(--color-text-soft);
		margin-top: 6px;
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
</style>
