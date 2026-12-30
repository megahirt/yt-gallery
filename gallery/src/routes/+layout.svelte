<script lang="ts">
	import '../app.css';
	import { setContext, untrack } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { page } from '$app/state';
	import { videoStore } from '$lib/stores/videos.svelte';
	import { tv } from '$lib/tv.svelte';
	import { startTvRemote } from '$lib/tv-remote.svelte';
	import { connection, playThere, startConnection } from '$lib/tv-connection.svelte';
	import TvBar from '$lib/components/TvBar.svelte';
	import TvConnected from '$lib/components/tv/TvConnected.svelte';

	let { children } = $props();

	setContext('videoStore', videoStore);

	$effect(() => {
		if (tv.on) document.documentElement.setAttribute('data-tv', '');
		else document.documentElement.removeAttribute('data-tv');
	});

	$effect(() => {
		if (!tv.on) return;
		return startTvRemote((id) => {
			// From one video to the next, so that Back still goes to the list.
			goto(`${base}/video/${id}`, { replaceState: !!page.params.id });
		});
	});

	$effect(() => {
		if (!tv.on) return untrack(startConnection);
	});

	// While connected to a TV, a video that is tapped plays there. Not one that
	// is only come back to, or opened with a link from elsewhere.
	afterNavigate(({ type, to }) => {
		const id = to?.params?.id;
		if (!id || !connection.tv || (type !== 'link' && type !== 'goto')) return;
		const video = videoStore.videos.find((v) => v.id === id);
		if (video) playThere({ id, title: video.title });
	});

	$effect(() => {
		// Once: switching sites changes what load() reads.
		untrack(() => videoStore.load());
	});
</script>

{@render children()}
{#if tv.on}
	<TvConnected />
{:else}
	<TvBar />
{/if}
