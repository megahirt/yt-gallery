// The pages behind the Share button: /v/<video id>, one small standalone page per
// video, to share that video with anyone. A page holds only that video's own
// details. It must not link to, load or name anything else of the gallery: no
// site name, no videos.json or sites.json, no app code, no links to collections.
//
// build-sites.mjs writes them (v/<id>.html, which GitHub Pages serves at
// /v/<id>); vite.config.ts serves the same pages during development.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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

/** The page of one video, as listed in a site's videos.json. */
export function sharePage(/** @type {any} */ video) {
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
	</div>
	<div class="details">
		<h1>${escapeHtml(video.title)}</h1>
		<p class="meta">${escapeHtml(meta)}</p>
${collections.length ? `		<p class="meta">From: ${escapeHtml(collections.join(', '))}</p>\n` : ''}${video.description ? `		<p class="description">${escapeHtml(video.description)}</p>\n` : ''}	</div>
</main>
<script>${PLAYER_SCRIPT}</script>`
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
