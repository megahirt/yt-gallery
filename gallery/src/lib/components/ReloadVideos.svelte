<script lang="ts">
	import { reloadStore } from '$lib/stores/reload.svelte';
</script>

{#if reloadStore.ready}
	<div>
		<button type="button" onclick={reloadStore.start} disabled={reloadStore.busy}>
			<svg class:spin={reloadStore.busy} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M20 11a8 8 0 1 0-2.3 6.3" /><path d="M20 4v7h-7" />
			</svg>
			Reload from YouTube
		</button>
		<p role="status" class:failed={reloadStore.failed}>{reloadStore.message}</p>
	</div>
{/if}

<style>
	button {
		display: flex;
		width: 100%;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding: 8px 10px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		font-size: var(--text-small);
		color: var(--color-text);
		cursor: pointer;
		transition: background var(--transition-fast);
	}
	button:hover:not(:disabled) { background: var(--color-surface-alt); }
	button:disabled { color: var(--color-text-soft); cursor: default; }

	svg { width: 16px; height: 16px; }
	.spin { animation: spin 1.2s linear infinite; }
	@keyframes spin { to { transform: rotate(360deg); } }
	@media (prefers-reduced-motion: reduce) { .spin { animation: none; } }

	p { font-size: var(--text-small); color: var(--color-text-soft); }
	p:not(:empty) { margin-top: 6px; }
	.failed { color: #a33a2a; }
</style>
