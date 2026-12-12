<script lang="ts">
	import '../app.css';
	import { setContext } from 'svelte';
	import { videoStore } from '$lib/stores/videos.svelte';
	import { tv } from '$lib/tv.svelte';

	let { children } = $props();

	setContext('videoStore', videoStore);

	$effect(() => {
		if (tv.on) document.documentElement.setAttribute('data-tv', '');
		else document.documentElement.removeAttribute('data-tv');
	});

	$effect(() => {
		videoStore.load();
	});
</script>

{@render children()}
