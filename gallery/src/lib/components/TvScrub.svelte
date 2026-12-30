<script lang="ts">
	import { connection, control } from '$lib/tv-connection.svelte';

	// Drag to another place in the video on the TV. It is sent when let go.
	let { ondrag }: { ondrag?: (time: number | null) => void } = $props();

	let dragged = $state<number | null>(null);
	const time = $derived(dragged ?? connection.time);
	const clock = (s: number) => `${Math.floor(s / 60)} minutes ${Math.floor(s % 60)} seconds`;

	function drag(to: number | null) {
		dragged = to;
		ondrag?.(to);
	}
	async function drop(to: number) {
		const sent = control({ do: 'seek', to: Math.round(to) });
		drag(null);
		await sent;
	}
</script>

<input
	type="range"
	min="0"
	max={connection.duration || 1}
	step="1"
	value={time}
	disabled={!connection.duration}
	style:--done="{connection.duration ? (time / connection.duration) * 100 : 0}%"
	aria-label="Place in the video"
	aria-valuetext={clock(time)}
	oninput={(e) => drag(e.currentTarget.valueAsNumber)}
	onchange={(e) => drop(e.currentTarget.valueAsNumber)}
/>

<style>
	input {
		display: block;
		width: 100%;
		/* room for a finger; the line itself is thin */
		height: 28px;
		margin: 0;
		appearance: none;
		background: transparent;
		cursor: pointer;
		touch-action: none;
	}
	input::-webkit-slider-runnable-track {
		height: 4px;
		border-radius: 2px;
		background: linear-gradient(to right, var(--color-accent) var(--done), var(--scrub-rest, #cfc7bc) var(--done));
	}
	input::-webkit-slider-thumb {
		appearance: none;
		width: 16px;
		height: 16px;
		margin-top: -6px;
		border: 0;
		border-radius: 50%;
		background: var(--color-accent);
	}
	input::-moz-range-track {
		height: 4px;
		border-radius: 2px;
		background: linear-gradient(to right, var(--color-accent) var(--done), var(--scrub-rest, #cfc7bc) var(--done));
	}
	input::-moz-range-thumb {
		width: 16px;
		height: 16px;
		border: 0;
		border-radius: 50%;
		background: var(--color-accent);
	}
</style>
