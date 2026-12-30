<script lang="ts">
	import { getContext } from 'svelte';
	import { onMount, tick } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import type { Video } from '$lib/types';
	import { buildCollections, groupByKind, yearRange } from '$lib/collections';
	import { uploadYear, videoYear } from '$lib/dates';
	import Sidebar from '$lib/components/Sidebar.svelte';
	import { SITE_NAME } from '$lib/config';
	import MemorySlot from '$lib/components/MemorySlot.svelte';
	import { videoStore } from '$lib/stores/videos.svelte';
	import SearchBar from '$lib/components/SearchBar.svelte';
	import VideoCard from '$lib/components/VideoCard.svelte';
	import TvHome from '$lib/components/tv/TvHome.svelte';
	import CollectionRow from '$lib/components/CollectionRow.svelte';
	import { savedView, saveView, type View } from '$lib/view';
	import { tv } from '$lib/tv.svelte';

	type VideoStore = {
		videos: Video[];
		loading: boolean;
		error: string;
		load: () => Promise<void>;
	};

	const store = getContext<VideoStore>('videoStore');

	const initParams = page.url.searchParams;

	let searchQuery = $state(initParams.get('q') ?? '');
	let selectedCollection = $state<string | null>(initParams.get('collection'));
	let sortBy = $state<'videoDate' | 'uploadDate' | 'title'>(
		(initParams.get('sort') as 'videoDate' | 'uploadDate' | 'title') ?? 'videoDate'
	);
	let density = $state<'large' | 'medium' | 'list'>(
		(initParams.get('density') as 'large' | 'medium' | 'list') ?? 'medium'
	);
	// The address wins over the last choice, so a shared link opens as it was sent.
	const linkedView = initParams.get('view');
	let view = $state<View>(
		linkedView === 'collection' || linkedView === 'date' ? linkedView : savedView()
	);
	let content = $state<HTMLDivElement>();
	let sidebarOpen = $state(false);
	let canSyncUrl = $state(false);

	onMount(() => {
		canSyncUrl = true;
	});

	function chooseView(next: View) {
		view = next;
		saveView(next);
		content?.scrollTo(0, 0);
	}

	/** Opens a collection as a page of its own, so the Back button returns to the rows. */
	async function openCollection(title: string) {
		const u = new URL(window.location.href);
		u.searchParams.set('collection', title);
		await goto(u, { noScroll: true });
		content?.scrollTo(0, 0);
	}

	// Back and forward between the rows and a collection stay on this page.
	afterNavigate(({ from, to }) => {
		if (!to || from?.route.id !== to.route.id) return;
		const params = to.url.searchParams;
		selectedCollection = params.get('collection');
		searchQuery = params.get('q') ?? '';
		// The TV's address doesn't say which view it is.
		if (!tv.on) view = params.get('view') === 'date' ? 'date' : 'collection';
	});

	// The list scrolls inside the page, so its place has to be kept by hand.
	export const snapshot = {
		capture: () => content?.scrollTop ?? 0,
		restore: async (top: number) => {
			await tick();
			content?.scrollTo(0, top);
		}
	};

	function syncUrl() {
		if (typeof window === 'undefined') return;
		const u = new URL(page.url);
		searchQuery ? u.searchParams.set('q', searchQuery) : u.searchParams.delete('q');
		selectedCollection
			? u.searchParams.set('collection', selectedCollection)
			: u.searchParams.delete('collection');
		sortBy !== 'videoDate'
			? u.searchParams.set('sort', sortBy)
			: u.searchParams.delete('sort');
		view !== 'collection' ? u.searchParams.set('view', view) : u.searchParams.delete('view');
		density !== 'medium'
			? u.searchParams.set('density', density)
			: u.searchParams.delete('density');
		videoStore.chosenSite
			? u.searchParams.set('site', videoStore.chosenSite.id)
			: u.searchParams.delete('site');
		const next = `${u.pathname}${u.search}${u.hash}`;
		const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
		if (next !== current) {
			window.history.replaceState(window.history.state, '', next);
		}
	}

	$effect(() => {
		if (!canSyncUrl || tv.on) return;
		searchQuery;
		selectedCollection;
		sortBy;
		density;
		view;
		// Until the videos are loaded, the address says which site to show.
		if (store.loading) return;
		videoStore.chosenSite;
		syncUrl();
	});

	const allCollections = $derived(buildCollections(store.videos));
	const collectionGroups = $derived(groupByKind(allCollections));
	const currentCollection = $derived(
		selectedCollection ? (allCollections.find((c) => c.title === selectedCollection) ?? null) : null
	);
	// A catalog collection (a trip, a series) is shown in its own order.
	const inCollectionOrder = $derived(
		!!currentCollection && currentCollection.kind !== 'playlist' && !searchQuery.trim() && sortBy === 'videoDate'
	);

	// A link may be to a collection that was renamed or is only on another site.
	let linkedCollection = initParams.get('collection');
	$effect(() => {
		if (store.loading || store.error || !linkedCollection) return;
		const title = linkedCollection;
		linkedCollection = null;
		if (allCollections.some((c) => c.title === title)) return;
		const renamed = allCollections.find((c) => c.formerly.includes(title));
		if (renamed) selectedCollection = renamed.title;
		else {
			void videoStore.showSiteWith((v) => v.playlists.some((p) => p.title === title));
		}
	});

	const videoCounts = $derived.by<Map<string, number>>(() => {
		const counts = new Map<string, number>();
		for (const video of store.videos) {
			for (const p of video.playlists) {
				counts.set(p.title, (counts.get(p.title) ?? 0) + 1);
			}
		}
		return counts;
	});

	function matches(v: Video, q: string): boolean {
		return (
			v.title.toLowerCase().includes(q) ||
			v.description.toLowerCase().includes(q) ||
			v.tags.some((t) => t.toLowerCase().includes(q))
		);
	}

	const filteredVideos = $derived.by<Video[]>(() => {
		let result = store.videos;

		if (selectedCollection) {
			result = result.filter((v) => v.playlists.some((p) => p.title === selectedCollection));
		}

		if (searchQuery.trim()) {
			const q = searchQuery.toLowerCase();
			result = result.filter(
				(v) =>
					matches(v, q) || v.playlists.some((p) => p.title.toLowerCase().includes(q))
			);
		}

		if (inCollectionOrder && currentCollection) {
			const order = new Map(currentCollection.videos.map((v, i) => [v.id, i]));
			result = [...result].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
		} else if (sortBy === 'title') {
			result = [...result].sort((a, b) => a.title.localeCompare(b.title));
		} else if (sortBy === 'uploadDate') {
			result = [...result].sort(
				(a, b) => new Date(b.uploadDate).getTime() - new Date(a.uploadDate).getTime()
			);
		} else {
			result = [...result].sort((a, b) => {
				const da = a.videoDate ?? a.uploadDate;
				const db = b.videoDate ?? b.uploadDate;
				return new Date(db).getTime() - new Date(da).getTime();
			});
		}

		return result;
	});

	const showRows = $derived(view === 'collection' && !selectedCollection);

	// The rows of the "By collection" view. A search keeps the collections whose
	// name it matches whole, and of the others only the videos it matches.
	const collectionRows = $derived.by(() => {
		if (!showRows) return [];
		const q = searchQuery.trim().toLowerCase();
		const place = new Map(filteredVideos.map((v, i) => [v.id, i]));
		return collectionGroups
			.map((group) => ({
				...group,
				rows: group.collections
					.map((collection) => {
						let videos = collection.videos;
						if (q && !collection.title.toLowerCase().includes(q)) {
							videos = videos.filter((v) => matches(v, q));
						}
						// In the collection's own order, unless another one is chosen.
						if (sortBy !== 'videoDate') {
							videos = [...videos].sort((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0));
						}
						return { collection, videos };
					})
					.filter((row) => row.videos.length > 0)
			}))
			.filter((group) => group.rows.length > 0);
	});
	const looseVideos = $derived(showRows ? filteredVideos.filter((v) => !v.playlists.length) : []);

	type YearGroup = { year: number; videos: Video[] };

	const videoGroups = $derived.by<YearGroup[] | null>(() => {
		if (sortBy === 'title' || inCollectionOrder) return null;

		const map = new Map<number, Video[]>();
		for (const video of filteredVideos) {
			const year = sortBy === 'uploadDate' ? uploadYear(video.uploadDate) : videoYear(video);
			if (!map.has(year)) map.set(year, []);
			map.get(year)!.push(video);
		}
		return Array.from(map.entries())
			.sort(([a], [b]) => b - a)
			.map(([year, videos]) => ({ year, videos }));
	});

	const gridClass = $derived.by<string>(() => {
		if (density === 'large') return 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3';
		if (density === 'list') return 'grid grid-cols-1 gap-3';
		return 'grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5';
	});

	const showHero = $derived(!selectedCollection && !searchQuery.trim());
	const pageTitle = $derived(selectedCollection ?? 'All Videos');
</script>

<svelte:head>
	<title>{SITE_NAME}</title>
</svelte:head>

{#if tv.on}
	<TvHome
		videos={store.videos}
		query={page.url.searchParams.get('q') ?? ''}
		{view}
		onview={chooseView}
	/>
{:else}
<div class="flex" style="height: calc(100vh - var(--tv-bar)); background: var(--color-bg);">
	<!-- Mobile sidebar backdrop -->
	{#if sidebarOpen}
		<div
			class="fixed inset-0 z-20 lg:hidden"
			style="background: rgba(47,42,38,0.4);"
			role="presentation"
			onclick={() => (sidebarOpen = false)}
		></div>
	{/if}

	<!-- Sidebar -->
	<div
		class="fixed inset-y-0 left-0 z-30 transition-transform duration-200 lg:static lg:z-auto lg:translate-x-0 {sidebarOpen
			? 'translate-x-0'
			: '-translate-x-full'}"
	>
		<Sidebar
			groups={collectionGroups}
			bind:selectedCollection
			bind:sortBy
			{videoCounts}
			totalCount={store.videos.length}
		/>
	</div>

	<!-- Main content -->
	<div class="flex min-w-0 flex-1 flex-col overflow-hidden">
		<!-- Top bar -->
		<div class="topbar flex items-center gap-3 px-4 py-3">
			<!-- Hamburger (mobile) -->
			<button
				class="rounded-lg p-1.5 lg:hidden"
				style="color: var(--color-text-soft);"
				onclick={() => (sidebarOpen = !sidebarOpen)}
				aria-label="Toggle sidebar"
			>
				<svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16" />
				</svg>
			</button>

			<span class="shrink-0 text-base font-semibold" style="font-family: var(--font-heading); color: var(--color-text);">{pageTitle}</span>

			<!-- Search -->
			<div class="min-w-0 flex-1">
				<SearchBar bind:value={searchQuery} />
			</div>

			<!-- Density toggle -->
			<div class="flex shrink-0 items-center gap-1 rounded-lg p-1" style="border: 1px solid var(--color-border); background: var(--color-bg);">
				{#each (['large', 'medium', 'list'] as const) as d}
					<button
						onclick={() => (density = d)}
						class="rounded p-1.5 transition-colors"
						style={density === d
							? 'background: var(--color-surface); color: var(--color-accent); box-shadow: var(--shadow-soft);'
							: 'color: var(--color-accent-soft);'}
						title={d === 'large' ? 'Large grid' : d === 'medium' ? 'Medium grid' : 'List view'}
					>
						{#if d === 'large'}
							<svg class="h-4 w-4" viewBox="0 0 16 16" fill="currentColor">
								<rect x="1" y="1" width="6" height="6" rx="1" /><rect x="9" y="1" width="6" height="6" rx="1" />
								<rect x="1" y="9" width="6" height="6" rx="1" /><rect x="9" y="9" width="6" height="6" rx="1" />
							</svg>
						{:else if d === 'medium'}
							<svg class="h-4 w-4" viewBox="0 0 16 16" fill="currentColor">
								<rect x="1" y="1" width="4" height="4" rx="0.5" /><rect x="6" y="1" width="4" height="4" rx="0.5" /><rect x="11" y="1" width="4" height="4" rx="0.5" />
								<rect x="1" y="6" width="4" height="4" rx="0.5" /><rect x="6" y="6" width="4" height="4" rx="0.5" /><rect x="11" y="6" width="4" height="4" rx="0.5" />
								<rect x="1" y="11" width="4" height="4" rx="0.5" /><rect x="6" y="11" width="4" height="4" rx="0.5" /><rect x="11" y="11" width="4" height="4" rx="0.5" />
							</svg>
						{:else}
							<svg class="h-4 w-4" viewBox="0 0 16 16" fill="currentColor">
								<rect x="1" y="1" width="14" height="3" rx="1" /><rect x="1" y="6" width="14" height="3" rx="1" /><rect x="1" y="11" width="14" height="3" rx="1" />
							</svg>
						{/if}
					</button>
				{/each}
			</div>
		</div>

		<!-- Scrollable content -->
		<div class="main-content flex-1 overflow-y-auto" bind:this={content}>
			{#if !selectedCollection}
				<div class="views px-4 pt-3" role="group" aria-label="Show the videos">
					{#each [['collection', 'By collection'], ['date', 'By date']] as [id, label] (id)}
						<button type="button" aria-pressed={view === id} onclick={() => chooseView(id as View)}>{label}</button>
					{/each}
				</div>
			{:else if view === 'collection'}
				<div class="px-4 pt-3">
					<button type="button" class="back" onclick={() => (selectedCollection = null)}>← All collections</button>
				</div>
			{/if}
			{#if showHero}
				<MemorySlot videos={store.videos} />
			{/if}

			<div class="p-4">
				{#if currentCollection && !searchQuery.trim()}
					<div class="collection-head mb-4">
						<p class="collection-years">{yearRange(currentCollection.years)} · {currentCollection.videos.length} videos</p>
						{#if currentCollection.description}
							<p class="collection-desc">{currentCollection.description}</p>
						{/if}
					</div>
				{/if}
				{#if store.loading}
					<p class="mt-8 text-center" style="color: var(--color-text-soft);">Loading videos...</p>
				{:else if store.error}
					<p class="mt-8 text-center" style="color: var(--color-accent);">{store.error}</p>
				{:else if filteredVideos.length === 0}
					<p class="mt-8 text-center" style="color: var(--color-text-soft);">No videos found.</p>
				{:else if showRows}
					{#each collectionRows as group (group.kind)}
						<section class="kind-group">
							<h2>{group.label}</h2>
							{#each group.rows as row (row.collection.id)}
								<CollectionRow
									collection={row.collection}
									videos={row.videos}
									large={density === 'large'}
									onopen={() => openCollection(row.collection.title)}
								/>
							{/each}
						</section>
					{/each}
					{#if looseVideos.length}
						<section class="kind-group">
							<h2>Not in a collection</h2>
							<div class={gridClass}>
								{#each looseVideos as video (video.id)}
									<VideoCard {video} {density} />
								{/each}
							</div>
						</section>
					{/if}
				{:else if sortBy === 'title' || inCollectionOrder}
					<div class={gridClass}>
						{#each filteredVideos as video (video.id)}
							<VideoCard {video} {density} />
						{/each}
					</div>
				{:else}
					{#each videoGroups ?? [] as group (group.year)}
						<div class="mb-8">
							<div class="mb-3 flex items-center gap-3">
								<h2 class="text-sm font-semibold" style="font-family: var(--font-body); color: var(--color-text-soft); letter-spacing: 0.05em;">{group.year}</h2>
								<div class="h-px flex-1" style="background: var(--color-border);"></div>
							</div>
							<div class={gridClass}>
								{#each group.videos as video (video.id)}
									<VideoCard {video} {density} />
								{/each}
							</div>
						</div>
					{/each}
				{/if}
			</div>
		</div>
	</div>
</div>
{/if}

<style>
	.views {
		display: flex;
		gap: 6px;
	}
	.views button {
		padding: 7px 16px;
		border: 1px solid var(--color-border);
		border-radius: 999px;
		background: var(--color-surface);
		color: var(--color-text-soft);
		font-size: var(--text-small);
		font-weight: 500;
	}
	.views button:hover {
		color: var(--color-accent);
	}
	.views button[aria-pressed='true'] {
		border-color: var(--color-accent);
		background: color-mix(in srgb, var(--color-accent) 12%, var(--color-surface));
		color: var(--color-accent);
	}
	.back {
		padding: 4px 0;
		font-size: var(--text-small);
		font-weight: 500;
		color: var(--color-accent);
	}
	.kind-group {
		margin-bottom: 36px;
	}
	.kind-group h2 {
		margin: 8px 0 16px;
		padding-bottom: 6px;
		border-bottom: 1px solid var(--color-border);
		font-family: var(--font-heading);
		font-size: 1.4rem;
		font-weight: 600;
		color: var(--color-text);
	}
	.collection-head {
		max-width: 70ch;
	}
	.collection-years {
		font-size: var(--text-small);
		color: var(--color-accent);
		font-weight: 500;
	}
	.collection-desc {
		margin-top: 4px;
		color: var(--color-text-soft);
		font-size: var(--text-small);
		line-height: 1.5;
	}
</style>
