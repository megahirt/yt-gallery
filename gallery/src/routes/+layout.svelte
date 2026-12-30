<script lang="ts">
	import '../app.css';
	import { setContext, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { page } from '$app/state';
	import { videoStore } from '$lib/stores/videos.svelte';
	import { tv } from '$lib/tv.svelte';
	import { startTvRemote } from '$lib/tv-remote.svelte';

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
		// Once: switching sites changes what load() reads.
		untrack(() => videoStore.load());
	});
</script>

{@render children()}
