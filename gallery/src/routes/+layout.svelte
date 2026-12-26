<script lang="ts">
	import '../app.css';
	import { setContext, untrack } from 'svelte';
	import { videoStore } from '$lib/stores/videos.svelte';
	import { tv } from '$lib/tv.svelte';

	let { children } = $props();

	setContext('videoStore', videoStore);

	$effect(() => {
		if (tv.on) document.documentElement.setAttribute('data-tv', '');
		else document.documentElement.removeAttribute('data-tv');
	});

	$effect(() => {
		// Once: switching sites changes what load() reads.
		untrack(() => videoStore.load());
	});
</script>

{@render children()}
