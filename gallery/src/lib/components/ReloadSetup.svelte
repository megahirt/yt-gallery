<script lang="ts">
	import { reloadStore } from '$lib/stores/reload.svelte';

	// GitHub fills in its form from this address, all but the repository.
	const NEW_KEY =
		'https://github.com/settings/personal-access-tokens/new?name=Video+gallery+reload&target_name=megahirt&expires_in=365&actions=write';

	let key = $state('');
	let checking = $state(false);
	let error = $state('');

	async function save(event: SubmitEvent) {
		event.preventDefault();
		checking = true;
		error = '';
		try {
			await reloadStore.saveKey(key.trim());
			key = '';
		} catch (e) {
			error = (e as Error).message;
		} finally {
			checking = false;
		}
	}
</script>

<section class="space-y-3 rounded border border-surface-300-700 p-4" aria-labelledby="reload-title">
	<h2 id="reload-title" class="text-lg font-bold">Reload from YouTube</h2>
	{#if reloadStore.ready}
		<p>This browser has the key, so the button is at the bottom of the gallery’s sidebar.</p>
		<button type="button" class="btn preset-tonal" onclick={reloadStore.forgetKey}>Remove the key from this browser</button>
	{:else}
		<p>The button needs a GitHub key, once in each browser you use it in.</p>
		<ol class="list-decimal space-y-1 pl-5">
			<li><a class="underline" href={NEW_KEY} target="_blank" rel="noopener noreferrer">Make a key on GitHub</a>.</li>
			<li>Under <b>Repository access</b>, choose <b>Only select repositories</b>, then <b>yt-gallery</b>.</li>
			<li>Under <b>Permissions</b>, check that <b>Actions</b> says <b>Read and write</b>.</li>
			<li>Generate it, copy it, and paste it here:</li>
		</ol>
		<form class="flex flex-wrap gap-2" onsubmit={save}>
			<input class="input min-w-0 flex-1" type="password" autocomplete="off" required bind:value={key} aria-label="GitHub key" placeholder="github_pat_…" />
			<button class="btn preset-filled-primary-500" disabled={checking}>{checking ? 'Checking…' : 'Save'}</button>
		</form>
		{#if error}<p class="text-error-500" role="alert">{error}</p>{/if}
	{/if}
</section>
