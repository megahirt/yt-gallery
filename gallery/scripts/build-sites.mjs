// Builds every site into one folder that is deployed as a whole:
//
//   build-sites/index.html       the front page: a picture, no links
//   build-sites/<main path>/     the main site: starts with its own videos and
//                                switches to any other site's
//   build-sites/work/            the "work" site on its own, served at /work/, and so on
//   build-sites/v/<id>.html      a standalone page per video, to share it (/v/<id>)
//   build-sites/<main path>/sites.json  the list the main site's switcher reads
//   build-sites/404.html         loads the site an unknown path belongs to
//
// The main site's path is private (catalog/site_paths.json). The deploy logs are
// public, so never print a path, and never write one outside the main site.
//
// Usage:
//   node scripts/build-sites.mjs                     data from ../fetch
//   node scripts/build-sites.mjs --from-live <url>   data from the deployed site
//
// The data folder holds sites.json plus one videos file per site, as written
// by fetch/make_simple_video_list.py. `--from-live` downloads the same files
// from a deployed copy first; the deploy uses it when the YouTube fetch fails.
//
// A site without videos is not built (and so not offered by the switcher),
// except the main site (the first in the list).

import { execFileSync } from 'node:child_process';
import {
	copyFileSync,
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHELL, writeRootPages } from './root-pages.mjs';
import { videosOnce, writeSharePages } from './share-pages.mjs';

const GALLERY = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(GALLERY, 'build-sites');
const STATIC_VIDEOS = join(GALLERY, 'static', 'videos.json');

const args = process.argv.slice(2);
const liveIndex = args.indexOf('--from-live');
const liveUrl = liveIndex >= 0 ? args[liveIndex + 1]?.replace(/\/$/, '') : null;
if (liveIndex >= 0 && !liveUrl) throw new Error('--from-live needs the URL of the deployed site');

let dataDir = join(GALLERY, '..', 'fetch');

async function download(url, file) {
	const res = await fetch(url, { cache: 'no-store' });
	if (!res.ok) throw new Error(`Download of ${basename(file)}: HTTP ${res.status}`);
	writeFileSync(file, await res.text());
}

async function downloadLiveData() {
	dataDir = join(GALLERY, '.live-data');
	rmSync(dataDir, { recursive: true, force: true });
	mkdirSync(dataDir, { recursive: true });
	// The list of sites is in the main site's folder, whose path only the private
	// catalog knows. Without the catalog this fails, and what is live stays live.
	const pathsFile = join(GALLERY, '..', 'fetch', 'catalog', 'site_paths.json');
	const mainPath = existsSync(pathsFile) && JSON.parse(readFileSync(pathsFile, 'utf8')).family;
	if (!mainPath) throw new Error('--from-live needs the main site path from the catalog (site_paths.json)');
	await download(`${liveUrl}${mainPath}/sites.json`, join(dataDir, 'sites.json'));
	for (const site of JSON.parse(readFileSync(join(dataDir, 'sites.json'), 'utf8'))) {
		await download(`${liveUrl}${site.path}/videos.json`, join(dataDir, site.file));
	}
}

if (liveUrl) await downloadLiveData();

const [mainSite, ...otherSites] = JSON.parse(readFileSync(join(dataDir, 'sites.json'), 'utf8'));
const sites = [mainSite, ...otherSites.filter((site) => site.count > 0)];

// static/videos.json is also the local development sample; put it back after.
const savedVideos = existsSync(STATIC_VIDEOS) ? readFileSync(STATIC_VIDEOS) : null;
if (sites.some((site) => !site.path)) throw new Error('Every site needs a path: run make_simple_video_list.py again');
rmSync(OUT, { recursive: true, force: true });

try {
	for (const site of sites) {
		console.log(`\n=== Building ${site.id} (${site.count} videos) ===`);
		copyFileSync(join(dataDir, site.file), STATIC_VIDEOS);
		execFileSync('npx', ['vite', 'build'], {
			cwd: GALLERY,
			stdio: 'inherit',
			env: {
				...process.env,
				BASE_PATH: site.path,
				VITE_SITE_ID: site === mainSite ? 'main' : site.id,
				VITE_SITE_NAME: site.title
			}
		});
		const target = join(OUT, site.path);
		mkdirSync(dirname(target), { recursive: true });
		cpSync(join(GALLERY, 'build'), target, { recursive: true });
		renameSync(join(target, '404.html'), join(target, SHELL));
		const samsungPage = join(target, 'samsung-tv', 'index.html');
		const version = process.env.PUBLIC_BUILD_VERSION || 'dev';
		writeFileSync(samsungPage, readFileSync(samsungPage, 'utf8').replace('class="version">dev<', `class="version">${version}<`));
		// Installed as an app, each site carries its own name.
		const manifestFile = join(target, 'manifest.webmanifest');
		const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
		if (site !== mainSite) Object.assign(manifest, { name: site.title, short_name: site.label });
		writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
	}
} finally {
	if (savedVideos) writeFileSync(STATIC_VIDEOS, savedVideos);
	else rmSync(STATIC_VIDEOS, { force: true });
}

const shared = writeSharePages(
	OUT,
	videosOnce(sites.map(({ id, file }) => ({ id, videos: JSON.parse(readFileSync(join(dataDir, file), 'utf8')) })))
);
console.log(`\nWrote ${shared} share pages (/v/<id>)`);

// Only the main site may know about the others.
writeFileSync(join(OUT, mainSite.path, 'sites.json'), JSON.stringify(sites, null, 2) + '\n');
writeRootPages(OUT, join(GALLERY, 'static'));
console.log(`\nBuilt ${sites.map((site) => site.id).join(', ')} → ${OUT}`);
