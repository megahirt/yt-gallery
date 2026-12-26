// What is at the root of the domain: a front page with only a picture, and the
// 404.html that GitHub Pages serves for every unknown path. Both can be read by
// anyone, so neither may name a site or its path.

import { copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { unavailablePage } from './share-pages.mjs';

/**
 * Each site's SvelteKit fallback page (its app shell) is published under this
 * name, because GitHub Pages allows only one 404.html per domain.
 */
export const SHELL = 'app-shell.html';

/** The front page: the picture and the name, no links. */
export function frontPage() {
	return `<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1" />
	<meta name="robots" content="noindex, nofollow" />
	<meta name="theme-color" content="#A67C52" />
	<title>Hirt Videos</title>
	<link rel="icon" href="/favicon.png" type="image/png" sizes="32x32" />
	<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
	<style>
		body { margin: 0; min-height: 100vh; min-height: 100svh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 28px; background: linear-gradient(135deg, #b98d5f, #8a643f); }
		img { width: min(70vmin, 420px); height: auto; border-radius: 24%; box-shadow: 0 18px 50px rgba(47, 42, 38, 0.35); }
		h1 { margin: 0; color: #F5F3EF; font: 700 clamp(2rem, 7vmin, 3.25rem)/1.1 "Playfair Display", Georgia, serif; letter-spacing: 0.01em; }
	</style>
</head>
<body>
	<img src="/icon-512.png" width="512" height="512" alt="Chris with a very big smile" />
	<h1>Hirt Videos</h1>
</body>
</html>
`;
}

/**
 * Loads the app of the site the address belongs to, which then shows the right
 * page. The site is the first part of the address, and whether there is one is
 * found out by asking for its app, so this page holds no list of sites.
 */
export function notFoundPage() {
	const unavailable = JSON.stringify(unavailablePage()).replace(/</g, '\\u003c');
	return `<!doctype html>
<html lang="en">
	<head>
		<meta charset="utf-8" />
		<meta name="robots" content="noindex, nofollow" />
		<title>Loading…</title>
		<script>
			(function () {
				function show(html) {
					document.open();
					document.write(html);
					document.close();
				}
				var parts = location.pathname.split('/').filter(Boolean);
				var id = /^[\\w-]+$/.test(parts[1] || '') ? parts[1] : '';
				if (parts[0] === 'v') {
					// A trailing slash is the only thing that can be wrong with a good link.
					if (id && location.pathname === '/v/' + id + '/') location.replace('/v/' + id);
					// Only once this page has been read can another replace it.
					else addEventListener('DOMContentLoaded', function () { show(${unavailable}); });
					return;
				}
				// Links from when the gallery was at the root of the domain.
				if (parts[0] === 'video' && id) return location.replace('/v/' + id);
				fetch('/' + parts[0] + '/${SHELL}', { cache: 'no-store' })
					.then(function (res) {
						if (!res.ok) throw new Error('no such site');
						return res.text();
					})
					.then(show)
					.catch(function () { location.replace('/'); });
			})();
		</script>
	</head>
	<body></body>
</html>
`;
}

/**
 * The gallery was at the root until v1.21, and its service worker is still
 * installed in the browsers that opened it. This one replaces it, clears what
 * it stored and removes itself. The sites have their own, under their paths.
 */
const RETIRED_SERVICE_WORKER = `self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) {
	event.waitUntil(
		caches.keys()
			.then(function (keys) {
				return Promise.all(keys
					.filter(function (key) { return key.indexOf('gallery:/:') === 0 || key.indexOf('gallery-') === 0; })
					.map(function (key) { return caches.delete(key); }));
			})
			.then(function () { return self.registration.unregister(); })
	);
});
`;

export function writeRootPages(/** @type {string} */ outDir, /** @type {string} */ staticDir) {
	writeFileSync(join(outDir, 'index.html'), frontPage());
	writeFileSync(join(outDir, '404.html'), notFoundPage());
	writeFileSync(join(outDir, 'service-worker.js'), RETIRED_SERVICE_WORKER);
	for (const file of ['favicon.png', 'apple-touch-icon.png', 'icon-512.png', 'robots.txt']) {
		copyFileSync(join(staticDir, file), join(outDir, file));
	}
}
