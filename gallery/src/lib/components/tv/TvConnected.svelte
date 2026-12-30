<script lang="ts">
	import { phoneLink } from '$lib/tv-remote.svelte';

	// The thin strip at the top of the TV while a phone is connected, also over a video.
	$effect(() => {
		document.documentElement.toggleAttribute('data-tv-connected', phoneLink.connected);
	});
</script>

{#if phoneLink.connected}
	<div class="tv-connected" role="status">
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true">
			<rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18.5h2" />
		</svg>
		Connected to a phone
	</div>
{/if}

<style>
	.tv-connected {
		position: fixed;
		inset: 0 0 auto;
		z-index: 60;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		height: var(--tv-bar);
		background: rgba(166, 124, 82, 0.92);
		color: #fff;
		font-size: 0.9375rem;
		font-weight: 600;
		pointer-events: none;
	}
	svg {
		width: 16px;
		height: 16px;
	}
</style>
