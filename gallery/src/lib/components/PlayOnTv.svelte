<script lang="ts">
	import {
		controlTv,
		hasOwnApp,
		linkedTvs,
		pairTv,
		playOnTv,
		rememberTvs,
		TvError,
		tvStatus,
		type LinkedTv,
		type TvCommand,
		type TvStatus
	} from '$lib/play-on-tv';
	import type { Video } from '$lib/types';

	let { video }: { video: Video } = $props();

	let dialog: HTMLDialogElement;
	let input = $state<HTMLInputElement>();
	let list = $state<HTMLUListElement>();
	let tvs = $state<LinkedTv[]>([]);
	/** The one being played on. */
	let tv = $state<LinkedTv | null>(null);
	let code = $state('');
	let name = $state('');
	let step = $state<'choose' | 'edit' | 'link' | 'busy' | 'sent' | 'remote' | 'error'>('link');
	let error = $state('');
	// Answers to a request that was closed or replaced are ignored.
	let request = 0;

	function open() {
		dialog.showModal();
		tvs = linkedTvs();
		code = name = '';
		if (tvs.length === 1) use(tvs[0]);
		else if (tvs.length) choose();
		else askCode();
	}

	function choose() {
		request++;
		tv = null;
		error = '';
		step = 'choose';
		setTimeout(() => list?.querySelector('button')?.focus());
	}

	function askCode(message = '') {
		request++;
		tv = null;
		error = message;
		step = 'link';
		// The field is there once the window shows this state.
		setTimeout(() => input?.focus());
	}

	function setTvs(next: LinkedTv[]) {
		tvs = next;
		rememberTvs(next);
	}
	const without = (gone: LinkedTv) => tvs.filter((t) => t.screenId !== gone.screenId);

	function rename(item: LinkedTv, to: string) {
		if (to.trim()) setTvs(tvs.map((t) => (t.screenId === item.screenId ? { ...t, name: to.trim() } : t)));
	}

	function remove(item: LinkedTv) {
		setTvs(without(item));
		if (!tvs.length) askCode();
	}

	async function link(event: SubmitEvent) {
		event.preventDefault();
		const current = ++request;
		step = 'busy';
		error = '';
		try {
			const linked = await pairTv(code);
			// Linking a TV again keeps the name it was given.
			const before = tvs.find((t) => t.screenId === linked.screenId);
			linked.name = name.trim() || before?.name || linked.name;
			setTvs([...without(linked), linked]);
			if (current !== request) return;
			code = name = '';
			await play(linked);
		} catch (e) {
			if (current === request) askCode((e as Error).message);
		}
	}

	// ---------- A TV with the gallery's own app: this window is its remote ----------
	const REFRESH_MS = 2000;
	/** How long the TV gets to show the video it was sent. */
	const STARTING_MS = 10_000;

	let status = $state<TvStatus['state']>(null);
	/** When the TV said so, by this device's clock. */
	let statusAt = $state(0);
	let now = $state(Date.now());
	let startingUntil = $state(0);
	let note = $state('');

	const starting = $derived(status?.videoId !== video.id && now < startingUntil);
	const time = $derived.by(() => {
		if (!status) return 0;
		const t = status.time + (status.is === 'playing' ? (now - statusAt) / 1000 : 0);
		return Math.max(0, status.duration ? Math.min(t, status.duration) : t);
	});
	const clock = (seconds: number) => {
		const s = Math.floor(seconds);
		const parts = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
		if (!parts[0]) parts.shift();
		return parts.map((n, i) => (i ? String(n).padStart(2, '0') : n)).join(':');
	};
	const isOn = (state: TvStatus['state']) => !!state && state.is !== 'ended';

	function setStatus(next: TvStatus) {
		status = next.state;
		now = Date.now();
		statusAt = now - next.age * 1000;
	}

	/** Play on it, unless it is already playing something: then ask. */
	async function use(on: LinkedTv) {
		if (!hasOwnApp(on)) return play(on);
		tv = on;
		const current = ++request;
		step = 'busy';
		error = note = '';
		startingUntil = 0;
		try {
			const found = await tvStatus(on.screenId);
			if (current !== request) return;
			setStatus(found);
			if (found.on && isOn(found.state)) {
				step = 'remote';
				return;
			}
		} catch {
			// Playing tells what is wrong.
			if (current !== request) return;
		}
		await play(on);
	}

	async function control(command: TvCommand, done = '') {
		if (!tv) return;
		const current = request;
		error = note = '';
		try {
			await controlTv(tv.screenId, command);
			if (current === request) note = done;
		} catch (e) {
			if (current === request) error = (e as Error).message;
		}
	}

	$effect(() => {
		const on = tv;
		if (step !== 'remote' || !on) return;
		let stopped = false;
		const tick = setInterval(() => (now = Date.now()), 500);
		let timer: ReturnType<typeof setTimeout>;
		const refresh = async () => {
			try {
				const found = await tvStatus(on.screenId);
				if (!stopped) setStatus(found);
			} catch {
				// Shown as it was until the next answer.
			}
			if (!stopped) timer = setTimeout(refresh, REFRESH_MS);
		};
		timer = setTimeout(refresh, 700);
		return () => {
			stopped = true;
			clearInterval(tick);
			clearTimeout(timer);
		};
	});

	async function play(on: LinkedTv) {
		tv = on;
		const current = ++request;
		step = 'busy';
		error = '';
		try {
			await playOnTv(on.screenId, video.id);
			if (current !== request) return;
			if (hasOwnApp(on)) {
				now = Date.now();
				startingUntil = now + STARTING_MS;
				step = 'remote';
			} else step = 'sent';
		} catch (e) {
			if (current !== request) return;
			if (e instanceof TvError && e.code === 'unlinked') {
				setTvs(without(on));
				name = on.name;
				askCode(e.message);
			} else {
				error = (e as Error).message;
				step = 'error';
			}
		}
	}
</script>

<button onclick={open} class="open-btn" title="Play on TV" aria-label="Play on TV">
	<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<rect x="2.5" y="4" width="19" height="13" rx="2" /><path d="M8 21h8" /><path d="M10.5 8v5l4-2.5z" fill="currentColor" />
	</svg>
</button>

<!-- A click on the dialog itself, not on what is in it, is one beside the window. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
	bind:this={dialog}
	aria-labelledby="play-on-tv-title"
	onclick={(e) => e.target === dialog && dialog.close()}
	onclose={() => {
		request++;
		step = 'link'; // No more questions to the TV.
	}}
>
	<div class="window">
		<h2 id="play-on-tv-title">Play on TV</h2>

		{#if step === 'choose' || step === 'edit'}
			<ul bind:this={list}>
				{#each tvs as item (item.screenId)}
					<li>
						{#if step === 'edit'}
							<input value={item.name} onchange={(e) => rename(item, e.currentTarget.value)} aria-label="Name of {item.name}" />
							<button onclick={() => remove(item)} aria-label="Remove {item.name}">Remove</button>
						{:else}
							<button class="tv" onclick={() => use(item)}>{item.name}</button>
						{/if}
					</li>
				{/each}
			</ul>
		{:else if step === 'link'}
			<ol>
				<li>On the TV, open <b>Hirt Videos</b> and choose <b>Phone</b> on the left.</li>
				<li>Type the code from the TV here:</li>
			</ol>
			<form onsubmit={link}>
				<input bind:this={input} bind:value={code} inputmode="numeric" autocomplete="off" required aria-label="TV code" placeholder="123 456" />
				<input bind:value={name} autocomplete="off" maxlength="40" aria-label="Name for this TV" placeholder="Name, like Living room" />
				<button class="primary">Play</button>
			</form>
			<p class="note">You only do this once for each TV. This browser remembers it.</p>
			<p class="note">
				No Hirt Videos on that TV? Open its YouTube app, go to <b>Settings</b>, then <b>Link with TV code</b>.
			</p>
		{:else if step === 'remote' && tv}
			<p class="on">On {tv.name}</p>
			{#if starting}
				<p class="title">Starting…</p>
			{:else if !status}
				<p class="title">Nothing is playing</p>
			{:else}
				<p class="title">{status.title}</p>
				<progress max={status.duration || 1} value={time} aria-label="Progress"></progress>
				<p class="times"><span>{clock(time)}</span><span>{status.duration ? clock(status.duration) : ''}</span></p>
				<div class="controls">
					<button onclick={() => control({ do: 'skip', by: -10 })} aria-label="Back 10 seconds">−10 s</button>
					{#if status.is === 'paused' || status.is === 'ended'}
						<button class="primary" onclick={() => control({ do: 'resume' })}>Play</button>
					{:else}
						<button class="primary" onclick={() => control({ do: 'pause' })}>Pause</button>
					{/if}
					<button onclick={() => control({ do: 'skip', by: 10 })} aria-label="Forward 10 seconds">+10 s</button>
				</div>
				{#if status.queued}
					<p class="queue">
						Up next: {status.queued}
						{status.queued === 1 ? 'video' : 'videos'}
						<button onclick={() => control({ do: 'next' })}>Skip to it</button>
					</p>
				{/if}
			{/if}
			{#if !starting && status?.videoId !== video.id}
				<div class="this">
					<p>{video.title}</p>
					<button class="primary" onclick={() => tv && play(tv)}>Play now</button>
					{#if isOn(status)}
						<button onclick={() => control({ do: 'queue', videoId: video.id }, 'It will play next.')}>Play next</button>
					{/if}
				</div>
			{/if}
		{/if}

		<p class="status" class:error role="status">
			{#if error}
				{error}
			{:else if step === 'busy'}
				{tv ? `Sending to ${tv.name}…` : 'Linking…'}
			{:else if step === 'remote'}
				{note}
			{:else if step === 'sent'}
				Playing on {tv?.name}. Use the TV’s remote to pause or skip.
			{/if}
		</p>

		<div class="buttons">
			{#if step === 'error'}
				<button class="primary" onclick={() => tv && play(tv)}>Try again</button>
			{/if}
			{#if step === 'error' || step === 'sent' || step === 'remote'}
				<button onclick={choose}>Use another TV</button>
			{/if}
			{#if step === 'choose'}
				<button onclick={() => (step = 'edit')}>Edit</button>
				<button onclick={() => askCode()}>Add a TV</button>
			{/if}
			{#if step === 'edit' || (step === 'link' && tvs.length)}
				<button onclick={choose}>Back</button>
			{/if}
			<button onclick={() => dialog.close()}>{['sent', 'edit', 'remote'].includes(step) ? 'Done' : 'Cancel'}</button>
		</div>
	</div>
</dialog>

<style>
	.open-btn {
		display: inline-flex;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		padding: 8px;
		color: var(--color-text-soft);
		background: transparent;
		cursor: pointer;
		transition: background var(--transition-fast), color var(--transition-fast);
	}
	.open-btn:hover {
		background: var(--color-surface-alt);
		color: var(--color-text);
	}

	dialog {
		width: min(26rem, calc(100vw - 32px));
		margin: auto;
		padding: 0;
		border: 0;
		border-radius: var(--radius);
		background: var(--color-bg);
		color: var(--color-text);
		box-shadow: var(--shadow-lift);
	}
	dialog::backdrop { background: rgba(47, 42, 38, 0.45); }

	.window { padding: 24px; }

	h2 {
		font-family: var(--font-heading);
		font-size: var(--text-h3);
		font-weight: 600;
	}

	ol {
		margin: 12px 0;
		padding-left: 1.25rem;
		list-style: decimal;
		line-height: 1.7;
	}

	form {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	form input { flex-basis: 100%; }
	form button { margin-left: auto; }

	ul { margin-top: 12px; }
	ul li { display: flex; gap: 8px; }
	ul li + li { margin-top: 8px; }

	input {
		flex: 1;
		min-width: 0;
		padding: 10px 12px;
		border: 1px solid var(--color-accent-soft);
		border-radius: var(--radius-sm);
		background: #fff;
		font-size: 1rem;
		letter-spacing: 0.04em;
	}

	.note {
		margin-top: 8px;
		font-size: var(--text-small);
		color: var(--color-text-soft);
	}

	.on {
		margin-top: 8px;
		font-size: var(--text-small);
		color: var(--color-text-soft);
	}
	.title {
		font-size: 1.125rem;
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	progress {
		display: block;
		width: 100%;
		height: 6px;
		margin-top: 12px;
		appearance: none;
		border: 0;
		border-radius: 3px;
		background: var(--color-surface-alt);
		overflow: hidden;
	}
	progress::-webkit-progress-bar { background: var(--color-surface-alt); }
	progress::-webkit-progress-value { background: var(--color-accent); }
	progress::-moz-progress-bar { background: var(--color-accent); }
	.times {
		display: flex;
		justify-content: space-between;
		margin-top: 4px;
		font-size: var(--text-small);
		color: var(--color-text-soft);
		font-variant-numeric: tabular-nums;
	}
	.controls {
		display: grid;
		grid-template-columns: 1fr 1.4fr 1fr;
		gap: 8px;
		margin-top: 12px;
	}
	.window .controls button { padding: 14px 8px; }
	.queue {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-top: 12px;
	}
	.this {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 20px;
		padding-top: 16px;
		border-top: 1px solid var(--color-border);
	}
	.this p {
		flex-basis: 100%;
		overflow-wrap: anywhere;
	}

	.status { margin-top: 12px; }
	.status:empty { margin: 0; }
	.status.error { color: #a33a2a; }

	.buttons {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 8px;
		margin-top: 20px;
	}

	.window button {
		padding: 10px 16px;
		border-radius: var(--radius-sm);
		background: var(--color-surface-alt);
		font-size: var(--text-small);
		font-weight: 500;
		cursor: pointer;
	}
	.window button.tv {
		flex: 1;
		min-width: 0;
		padding: 14px 16px;
		font-size: 1rem;
		text-align: left;
		overflow-wrap: anywhere;
	}
	.window button.primary {
		background: var(--color-text);
		color: var(--color-bg);
	}
</style>
