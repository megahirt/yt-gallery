<script lang="ts">
	import { phoneLink, showCode } from '$lib/tv-remote.svelte';

	// Shows the code that links a phone to this TV. The remote's Back button
	// closes an open <dialog> (tv-nav.js in the TV app).
	let { onclose }: { onclose: () => void } = $props();

	let dialog: HTMLDialogElement;

	$effect(() => {
		const before = document.activeElement as HTMLElement | null;
		dialog.showModal();
		const stop = showCode();
		return () => {
			stop();
			before?.focus({ preventScroll: true });
		};
	});
</script>

<dialog bind:this={dialog} class="tv-phone" aria-labelledby="tv-phone-title" {onclose}>
	<h2 id="tv-phone-title">Play from your phone</h2>
	{#if phoneLink.linked}
		<p role="status">Your phone is linked. Videos you play on this TV from now on start by themselves while Hirt Videos is open here.</p>
	{:else if phoneLink.error}
		<p role="status">{phoneLink.error}</p>
	{:else}
		<ol>
			<li>On your phone, open a video in the gallery.</li>
			<li>Tap the TV button at the top.</li>
			<li>Type this code:</li>
		</ol>
		<p class="tv-code" role="status" aria-label="Code">
			{phoneLink.code ? `${phoneLink.code.slice(0, 3)} ${phoneLink.code.slice(3)}` : '··· ···'}
		</p>
		<p class="tv-note">Once for each phone. It remembers this TV.</p>
	{/if}
	<!-- svelte-ignore a11y_autofocus -->
	<button type="button" autofocus onclick={() => dialog.close()}>{phoneLink.linked ? 'Done' : 'Close'}</button>
</dialog>

<style>
	.tv-phone {
		width: 620px;
		margin: auto;
		padding: 36px 44px;
		border: 0;
		border-radius: var(--radius);
		background: var(--color-bg);
		color: var(--color-text);
		font-size: 1.375rem;
		line-height: 1.6;
		text-align: center;
	}
	.tv-phone::backdrop {
		background: rgba(47, 42, 38, 0.6);
	}
	h2 {
		font-family: var(--font-heading);
		font-size: 2rem;
		font-weight: 600;
		margin-bottom: 16px;
	}
	ol {
		display: inline-block;
		padding-left: 1.5rem;
		list-style: decimal;
		text-align: left;
	}
	.tv-code {
		margin: 12px 0;
		font-size: 4.5rem;
		font-weight: 700;
		line-height: 1.2;
		letter-spacing: 0.06em;
		color: var(--color-accent);
	}
	.tv-note {
		font-size: 1.125rem;
		color: var(--color-text-soft);
	}
	button {
		margin-top: 24px;
		padding: 10px 36px;
		font-size: 1.25rem;
		font-weight: 600;
		border-radius: 999px;
		background: var(--color-surface);
		outline: none;
	}
	button:focus {
		background: var(--color-accent);
		color: #fff;
	}
</style>
