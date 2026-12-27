// The pages behind the Share button: /v/<video id>, one small standalone page per
// video, to share that video with anyone. A page holds only that video's own
// details. It must not link to, load or name anything else of the gallery: no
// site name, no videos.json or sites.json, no app code, no links to collections.
//
// build-sites.mjs writes them (v/<id>.html, which GitHub Pages serves at
// /v/<id>); vite.config.ts serves the same pages during development.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TV_API } from '../src/lib/tv-api.js';

const escapeHtml = (/** @type {unknown} */ text) =>
	String(text ?? '').replace(
		/[&<>"']/g,
		(c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
	);

/** Same wording as `formatFilmedDate` in src/lib/dates.ts. */
function dateLine(/** @type {any} */ video) {
	const precision = video.videoDate ? video.date_precision : 'day';
	const date = new Date(video.videoDate ?? video.uploadDate);
	const text = date.toLocaleDateString('en-US', {
		year: 'numeric',
		...(precision === 'year' ? {} : { month: 'long' }),
		...(precision === 'year' || precision === 'month' ? {} : { day: 'numeric' }),
		timeZone: 'UTC'
	});
	return `${video.videoDate ? 'Filmed' : 'Uploaded'} ${text}`;
}

const STYLE = `
	:root { --bg: #F5F3EF; --surface: #EAE6DF; --text: #2F2A26; --soft: #6B645E; --border: #D6D0C8; }
	* { box-sizing: border-box; margin: 0; }
	body { min-height: 100vh; background: var(--bg); color: var(--text); font: 16px/1.5 "Inter", system-ui, sans-serif; }
	main { max-width: 56rem; margin: 0 auto; padding: 24px 16px; }
	h1 { font: 700 1.75rem/1.25 "Playfair Display", serif; letter-spacing: 0.01em; overflow-wrap: anywhere; }
	.player { position: relative; aspect-ratio: 16 / 9; border-radius: 12px; overflow: hidden; background: #1a1614; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08); }
	.player iframe, .player button, .player img { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; padding: 0; }
	.player button { background: none; cursor: pointer; }
	.player button:focus-visible { outline: 3px solid #A67C52; outline-offset: -3px; }
	.player img { object-fit: cover; }
	.player [hidden] { display: none; }
	.play { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(47, 42, 38, 0.2); transition: background 250ms ease; }
	button:hover .play { background: rgba(47, 42, 38, 0.32); }
	.play span { display: flex; align-items: center; justify-content: center; width: 64px; height: 64px; border-radius: 50%; background: rgba(245, 243, 239, 0.92); }
	.play svg { width: 28px; height: 28px; margin-left: 4px; }
	.details { margin-top: 16px; padding: 24px; border-radius: 12px; background: var(--surface); }
	.meta { margin-top: 10px; font-size: 0.875rem; color: var(--soft); }
	.description { margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--border); font-size: 0.9375rem; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
	.tv-open { display: flex; align-items: center; gap: 8px; margin: 16px 0 0 auto; padding: 10px 16px; border: 1px solid var(--border); border-radius: 8px; background: none; color: var(--text); font: inherit; font-size: 0.9375rem; font-weight: 500; cursor: pointer; }
	.tv-open:hover { background: var(--surface); }
	.tv-open svg { width: 20px; height: 20px; }
	dialog { width: min(26rem, calc(100vw - 32px)); margin: auto; padding: 24px; border: 0; border-radius: 12px; background: var(--bg); color: var(--text); box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08); }
	dialog::backdrop { background: rgba(47, 42, 38, 0.45); }
	dialog [hidden] { display: none; }
	dialog h2 { font: 600 1.375rem/1.3 "Playfair Display", serif; }
	dialog ol { margin: 12px 0; padding-left: 1.25rem; line-height: 1.7; }
	dialog form { display: flex; gap: 8px; }
	dialog input { flex: 1; min-width: 0; padding: 10px 12px; border: 1px solid #BFAFA0; border-radius: 8px; background: #fff; color: inherit; font: inherit; letter-spacing: 0.04em; }
	dialog button { padding: 10px 16px; border: 0; border-radius: 8px; background: #DDD8D0; color: var(--text); font: inherit; font-size: 0.875rem; font-weight: 500; cursor: pointer; }
	dialog button.primary { background: var(--text); color: var(--bg); }
	.note { margin-top: 8px; font-size: 0.875rem; color: var(--soft); }
	.status { margin-top: 12px; }
	.status:empty { margin: 0; }
	.status.error { color: #A33A2A; }
	.buttons { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 20px; }
	.missing { padding-top: 20vh; text-align: center; }
`;

function shell(/** @type {string} */ title, /** @type {string} */ head, /** @type {string} */ body) {
	return `<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1" />
	<meta name="robots" content="noindex, nofollow" />
	<title>${escapeHtml(title)}</title>
	<link rel="icon" href="/favicon.png" type="image/png" sizes="32x32" />
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Playfair+Display:wght@700&display=swap" rel="stylesheet" />
${head}	<style>${STYLE}</style>
</head>
<body>
${body}
</body>
</html>
`;
}

// Plays in place. When the video ends the picture comes back, so YouTube's
// suggestions of other videos are not left on screen.
const PLAYER_SCRIPT = `
	(function () {
		var player = document.querySelector('.player');
		var button = player.querySelector('button');
		var frame = null, timer = null, started = false;

		function stop() {
			clearInterval(timer);
			if (frame) frame.remove();
			frame = null;
			button.hidden = false;
		}

		button.addEventListener('click', function () {
			started = false;
			frame = document.createElement('iframe');
			frame.title = player.dataset.title;
			frame.allow = 'autoplay; fullscreen; picture-in-picture';
			frame.allowFullscreen = true;
			frame.src = 'https://www.youtube-nocookie.com/embed/' + player.dataset.id + '?autoplay=1&rel=0&enablejsapi=1';
			button.hidden = true;
			player.appendChild(frame);
			// The player reports its state once asked to; ask until it does.
			var tries = 0;
			timer = setInterval(function () {
				if (started || ++tries > 40) return clearInterval(timer);
				frame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 'page', channel: 'widget' }), '*');
			}, 500);
		});

		window.addEventListener('message', function (e) {
			if (!frame || e.source !== frame.contentWindow || e.origin !== 'https://www.youtube-nocookie.com') return;
			var message;
			try { message = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch (err) { return; }
			if (!message) return;
			var state = message.event === 'onStateChange' ? message.info : message.info && message.info.playerState;
			if (state === 1) started = true;
			if (state === 0 && started) stop();
		});
	})();
`;

// The same window and the same remembered TV as src/lib/components/PlayOnTv.svelte
// and src/lib/play-on-tv.ts, without the app: repeat changes in both.
const TV_BUTTON = `
	<button type="button" class="tv-open">
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="4" width="19" height="13" rx="2" /><path d="M8 21h8" /><path d="M10.5 8v5l4-2.5z" fill="currentColor" /></svg>
		Play on TV
	</button>`;
const TV_WINDOW = `
<dialog aria-labelledby="tv-title">
	<h2 id="tv-title">Play on TV</h2>
	<div class="link">
		<ol>
			<li>On the TV, open the YouTube app.</li>
			<li>Go to <b>Settings</b>, then <b>Link with TV code</b>.</li>
			<li>Type the code from the TV here:</li>
		</ol>
		<form><input inputmode="numeric" autocomplete="off" required aria-label="TV code" placeholder="123 456 789 012" /><button class="primary">Play</button></form>
		<p class="note">You only do this once. This browser remembers the TV.</p>
	</div>
	<p class="status" role="status"></p>
	<div class="buttons">
		<button type="button" class="again primary">Try again</button>
		<button type="button" class="other">Use another TV</button>
		<button type="button" class="close">Cancel</button>
	</div>
</dialog>`;
const TV_SCRIPT = `
	(function () {
		var KEY = 'linkedTv';
		var dialog = document.querySelector('dialog');
		var $ = function (selector) { return dialog.querySelector(selector); };
		var tv = null;
		// Answers to a request that was closed or replaced are ignored.
		var request = 0;

		function saved() {
			try {
				var found = JSON.parse(localStorage.getItem(KEY));
				return found && found.screenId ? found : null;
			} catch (e) { return null; }
		}
		function remember(next) {
			try {
				if (next) localStorage.setItem(KEY, JSON.stringify(next));
				else localStorage.removeItem(KEY);
			} catch (e) {}
		}
		function show(step, text) {
			$('.link').hidden = step !== 'link';
			$('.again').hidden = step !== 'error';
			$('.other').hidden = step !== 'error' && step !== 'sent';
			$('.close').textContent = step === 'sent' ? 'Done' : 'Cancel';
			$('.status').textContent = text || '';
			$('.status').classList.toggle('error', step === 'error' || step === 'link');
		}
		function askCode(message) {
			request++;
			tv = null;
			show('link', message);
			$('input').focus();
		}
		// done and failed are only called while this request is the current one.
		function call(body, done, failed) {
			var current = ++request;
			fetch(dialog.dataset.api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
				.then(function (res) { return res.json().then(function (answer) { return { ok: res.ok, answer: answer }; }); })
				.catch(function () {
					return { ok: false, answer: { code: 'failed', message: 'Could not send it to the TV. Check your internet connection and try again.' } };
				})
				.then(function (result) {
					if (current !== request) return;
					if (result.ok) done(result.answer);
					else failed(result.answer);
				});
		}
		function play() {
			show('busy', 'Sending to ' + tv.name + '…');
			call({ action: 'play', screenId: tv.screenId, videoId: document.querySelector('.player').dataset.id }, function () {
				show('sent', 'Playing on ' + tv.name + '. Use the TV’s remote to pause or skip.');
			}, function (error) {
				if (error.code !== 'unlinked') return show('error', error.message);
				remember(null);
				askCode(error.message);
			});
		}

		document.querySelector('.tv-open').addEventListener('click', function () {
			dialog.showModal();
			tv = saved();
			if (tv) play();
			else askCode();
		});
		$('form').addEventListener('submit', function (e) {
			e.preventDefault();
			show('busy', 'Linking…');
			call({ action: 'pair', code: $('input').value }, function (linked) {
				remember(linked);
				tv = linked;
				$('input').value = '';
				play();
			}, function (error) { askCode(error.message); });
		});
		$('.again').addEventListener('click', play);
		$('.other').addEventListener('click', function () { askCode(); });
		$('.close').addEventListener('click', function () { dialog.close(); });
		// A click on the dialog itself, not on what is in it, is one beside the window.
		dialog.addEventListener('mousedown', function (e) {
			var box = dialog.getBoundingClientRect();
			if (e.target === dialog && (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)) dialog.close();
		});
		dialog.addEventListener('close', function () { request++; });
	})();
`;

/** The page of one video, as listed in a site's videos.json. */
export function sharePage(/** @type {any} */ video, /** @type {string} */ tvApi = TV_API) {
	const { maxres, standard, high } = video.thumbnails ?? {};
	const picture = maxres ?? standard ?? high;
	const collections = (video.playlists ?? []).map((/** @type {any} */ p) => p.title);
	const meta = [dateLine(video), video.duration].filter(Boolean).join(' · ');
	const summary = (video.description ?? '').replace(/\s+/g, ' ').trim();
	const preview = summary.length > 200 ? `${summary.slice(0, 199).trimEnd()}…` : summary;

	const tags = [
		['og:type', 'video.other'],
		['og:title', video.title],
		['og:description', preview || meta],
		...(picture ? [['og:image', picture.url], ['og:image:width', picture.width], ['og:image:height', picture.height]] : [])
	];
	const head =
		tags.map(([name, value]) => `	<meta property="${name}" content="${escapeHtml(value)}" />\n`).join('') +
		'	<meta name="twitter:card" content="summary_large_image" />\n';

	return shell(
		video.title,
		head,
		`<main>
	<div class="player" data-id="${escapeHtml(video.id)}" data-title="${escapeHtml(video.title)}">
		<button type="button" aria-label="Play ${escapeHtml(video.title)}">
			${picture ? `<img src="${escapeHtml(picture.url)}" alt="" />` : ''}
			<span class="play"><span><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg></span></span>
		</button>
	</div>${TV_BUTTON}
	<div class="details">
		<h1>${escapeHtml(video.title)}</h1>
		<p class="meta">${escapeHtml(meta)}</p>
${collections.length ? `		<p class="meta">From: ${escapeHtml(collections.join(', '))}</p>\n` : ''}${video.description ? `		<p class="description">${escapeHtml(video.description)}</p>\n` : ''}	</div>
</main>${TV_WINDOW.replace('<dialog', `<dialog data-api="${escapeHtml(tvApi)}"`)}
<script>${PLAYER_SCRIPT}${TV_SCRIPT}</script>`
	);
}

/** What a link to a video that is not (or no longer) there shows. */
export function unavailablePage() {
	return shell('Video not available', '', '<main class="missing"><h1>This video isn’t available</h1></main>');
}

/**
 * The videos of all sites, once each. A video can be on several sites; its home
 * site's copy is used, which lists all its collections.
 * @param {{ id: string, videos: any[] }[]} sites
 */
export function videosOnce(sites) {
	const byId = new Map();
	for (const site of sites) {
		for (const video of site.videos) {
			if (!byId.has(video.id) || video.site === site.id) byId.set(video.id, video);
		}
	}
	return [...byId.values()];
}

/** Write v/<id>.html for every video into the folder that gets deployed. */
export function writeSharePages(/** @type {string} */ outDir, /** @type {any[]} */ videos) {
	const dir = join(outDir, 'v');
	mkdirSync(dir, { recursive: true });
	for (const video of videos) writeFileSync(join(dir, `${video.id}.html`), sharePage(video));
	return videos.length;
}
