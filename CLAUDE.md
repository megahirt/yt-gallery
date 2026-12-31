# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Family video gallery: a YouTube channel video fetcher (Python) + a static gallery UI (SvelteKit).

### Repo Structure

- `fetch/` — Python scripts for YouTube Data API v3
- `gallery/` — SvelteKit static site (Skeleton UI v4 + Tailwind CSS v4)
- `server/` — `play-on-tv.php`, the one file that runs on a server (hirtfamily.net, uploaded by hand)
- `.github/workflows/` — CI/CD (fetch-videos.yml, deploy.yml)

## Commands

### Fetch pipeline (Python)

```bash
cd fetch
uv sync                          # Install dependencies
uv run login.py                  # OAuth login (local only, opens browser)
uv run fetch_videos.py           # Fetch videos + playlists from YouTube API
uv run make_simple_video_list.py # Generate simplified videos.json
uv run export_recording_dates.py # Export CSV for bulk-editing recording dates
uv run set_recording_dates.py    # Push edited recording dates back to YouTube
uv run export_tags.py            # Export CSV for bulk-editing tags
uv run set_tags.py               # Push edited tags back to YouTube
uv run download_media.py         # 360p copy of every video → media/ (gitignored; for analysis; needs yt-dlp + ffmpeg)
uv run analyze_media.py --all    # Local AI proposals (Ollama + whisper.cpp) → proposals/ + proposals/index.html; tag list is catalog/tag_vocabulary.md (private)
uv run review.py                 # Local review page (127.0.0.1:8765) for the proposals; saves to catalog/ (review.json, catalog.json, pending_youtube.json)
uv run prune_deleted.py          # After deleting videos on YouTube (fetch first): moves their catalog entries to catalog/deleted.json and local files to deleted/ folders; --apply to do it
uv run export_file_names.py      # Original file names and sizes from YouTube → catalog/file_names.json, file_sizes.json
uv run match_local_files.py --root <family folder>  # Match the family video folders (OneDrive) to YouTube; stat only; writes catalog/local_files.json, rename_plan.csv, local_match_report.md
uv run rename_local_files.py     # Add [YouTube ID] to matched file names; --apply, --undo, --plan <csv> (logged in catalog/rename_log.csv)
uv run plan_local_names.py --since 2022  # Picture-check folder files against YouTube and propose "YYYY-MM-DD Title [ID]" names → catalog/name_plan.csv (reads files, so OneDrive downloads them)
uv run find_gaps.py              # Pair unmatched folder files with YouTube videos by length (to the second) and title → catalog/gap_report.md; lengths cached in catalog/local_durations.json; --probe reads them from the files (evict.swift frees each one again)
uv run decide_uploads.py         # Local page (127.0.0.1:8766) to choose which folder-only files go to YouTube: thumbnails from Quick Look/OneDrive (no downloads), duplicate suggestions; saves catalog/upload_decisions.json
uv run prepare_uploads.py        # Batch folders of links (15 each, YouTube Studio's limit) to the files chosen for upload → ~/Desktop/to-upload/; --download brings them down from OneDrive first
uv run set_upload_details.py     # After each Studio batch (fetch, export_file_names, match_local_files first): tidy title, recording date (file name, holidays, file date unless it is a DVD export day, else year only) and unlisted for the new uploads; --apply; --fix-dates redoes dates after a rule change; --skip ID ... leaves videos out; titles and dates given by the family go in catalog/upload_corrections.json and win; dates kept in catalog/upload_dates.csv
uv run decide_sites.py           # Local page (127.0.0.1:8768) to put collections of the main site on /hirt, /barton and /cousins too; saves catalog/site_collections.json (live at the next deploy after the catalog is pushed)
uv run cut_sections.py "<file>" ...  # Local page (127.0.0.1:8767) to mark sections to leave out of a folder video (e.g. one YouTube removed); --apply makes edited MP4 copies in ~/Desktop/to-upload/edited/ (originals untouched; marks in catalog/cuts.json)
uv run download_originals.py     # Best-quality copies of family videos missing from the folders → <family folder>/<year>/downloaded/ (--to-originals: fetch/originals/<year>/, gitignored)
uv run transcribe_media.py [ID ...]  # Full-length transcripts of media/ (whisper.cpp) → transcripts/<id>.txt (gitignored); skips ones already done
uv run apply_metadata.py         # Push catalog/metadata.json (new titles, descriptions, dates) to YouTube: dry run; --apply; --wait carries on across days (≈190 updates/day); --restore ID (originals in catalog/original_metadata.json)
uv run upload_thumbnails.py      # Set finished pictures (thumbnails/primary/<id>.jpg, gitignored) as YouTube thumbnails: dry run; --apply; --wait carries on across days (180/day); old ones are kept in thumbnails/original/
uv run pytest tests/             # Unit tests (mock all Google APIs)
```

#### Bulk-editing recording dates

Two separate tokens are used to keep write access off GitHub:

| Token | Script | Scope | Goes in GitHub Secrets? |
|---|---|---|---|
| `token.json` | `login.py` | `youtube.readonly` | Yes (`YOUTUBE_TOKEN_JSON`) |
| `token_write.json` | `login_write.py` | `youtube` (write) | **No — local only** |

Workflow:
1. `uv run login_write.py` → one-time local auth, saves `token_write.json`
2. `uv run export_recording_dates.py` → writes `recording_dates.csv` (gitignored)
3. Open the CSV in a spreadsheet; fill in `recording_date` (YYYY-MM-DD) for each video
4. `uv run set_recording_dates.py` → pushes dates to YouTube (≈0.3s per video)
5. `uv run fetch_videos.py && uv run make_simple_video_list.py` → sync the gallery

#### Bulk-editing tags

Same token setup as above (`token_write.json` required).

Workflow:
1. `uv run export_tags.py` → writes `tags.csv` (gitignored)
2. Open the CSV; edit the `tags` column (comma-separated). Blank = skip. `-` = clear all tags.
3. `uv run set_tags.py` → pushes tags to YouTube
4. `uv run fetch_videos.py && uv run make_simple_video_list.py` → sync the gallery

### Gallery (SvelteKit)

```bash
cd gallery
npm install                      # Install dependencies
npm run dev                      # Dev server (http://localhost:5173)
npm run dev:sample               # Dev server on :5174 with a generated sample library (thumbnails, dates, durations)
npm run build                    # Static build of one site → gallery/build/
npm run build:sites              # All sites → gallery/build-sites/ (what the deploy publishes; needs ../fetch/sites.json)
npm run preview                  # Preview production build
npm run check                    # Type check (svelte-kit sync + svelte-check)
npm run test:e2e                 # Playwright e2e tests
```

Uses `uv` for Python (3.14) and `npm` for the gallery.

## Architecture

### Fetch Pipeline

- All scripts use `Path(__file__).parent` (`HERE`) to resolve file paths relative to the script location
- `fetch_videos.py` auto-refreshes expired OAuth tokens using the refresh token in `token.json`
- Playlist memberships use "Strategy B" — iterating per-playlist rather than per-video to minimize API quota usage
- YouTube API responses are paginated in batches of 50 (API maximum); all pagination loops follow the same `nextPageToken` pattern
- `videos.json` field mappings are documented in `MAPPINGS.md`

### Gallery

- SvelteKit 5 with `adapter-static` (`fallback: '404.html'` provides an SPA shell for dynamic routes)
- `ssr = false` + `prerender = true` in `+layout.ts` — client-side SPA that fetches `/videos.json` at runtime via `fetch('/videos.json', { cache: 'no-store' })`
- Skeleton UI v4 + Tailwind CSS v4. The Cerberus theme is imported in `app.css` but is NOT activated via a `data-theme` attribute — the site uses custom CSS variables in `:root` for a pure light layout (`--gallery-bg`, `--sidebar-bg`, `--card-bg`, `--accent`, etc.)
- Layout is a **sidebar (240px) + main content**, defined in `+page.svelte` (NOT in `+layout.svelte`)
- Routes: `/` gallery, `/video/[id]` detail page, `/collections` browse page (cards per collection, grouped by kind), `/admin` standalone (its own layout)
- Collections: `catalog/collections.json` (private) lists collections `{id, title, kind, description, videos: [ordered ids], replaces: [YouTube playlist titles]}`. `make_simple_video_list.py` publishes each as a playlist ref `{id: "c-<id>", title, kind, description, position}` on its videos and drops the playlists it replaces. `src/lib/collections.ts` builds and groups them (`KINDS` order; plain YouTube playlists are kind `playlist`); the sidebar shows one collapsible group per kind. A selected catalog collection is listed in its own order (no year headings) while sorted by video date and not searching
- Home page views: "By collection" (the default; `CollectionRow.svelte`: a sideways row per collection, under its kind, up to 12 videos and "See all") or "By date" (year headings). `?view=` in the address wins; otherwise the last choice, kept in localStorage per site (`src/lib/view.ts`). TV mode has the same switch at the top of its left list (`TvRow.svelte`, `src/lib/tv-rows.ts`); its rows show all of a collection, adding cards as they are followed. The Android app's remote (`tv-nav.js`, inside the installed app) only finds what is on the screen, so each card in a row names its neighbours in `data-tv-left/right/up/down` and the row keeps a piece of the next card in view; the cards of the grids name theirs too, because comparing every card is slow while a button is held
- TV layout: made for a screen 1280 wide. Android TVs report 960, so `app.html` sets the viewport to 1280 for the TV app. The app scrolls with `scrollIntoView({behavior: 'smooth'})`, which starts over at every press; `TvHome` replaces it on the highlighted element with `src/lib/tv-glide.ts`, which keeps moving
- Version: the release tag (`PUBLIC_BUILD_VERSION`, `VERSION` in `config.ts`; "dev" locally) shows at the bottom of the sidebar and in the top right corner of the TV home. `build-sites.mjs` writes it into the Samsung page
- Metadata overlay: `catalog/metadata.json` holds new titles, descriptions and dates (`"2009"`, `"2009-07"` or a full day). `make_simple_video_list.py` shows entries not yet sent to YouTube (`catalog/metadata_applied.json`) right away and always sets `date_precision`; `formatFilmed` (and the Samsung TV copy) show "2009" or "July 2009" for year- or month-only dates. `date_about` (a closer guess such as `"2009-08"` for a video dated `"2009"`) only decides where the video is sorted; it is never shown or sent to YouTube. An upload day or DVD export day is not a filming date: use what the video shows
- `+layout.svelte` is minimal — it loads the video store once via `$effect` and provides it via Svelte context with `setContext('videoStore', ...)`
- Dynamic route `/video/[id]/+page.ts` requires `export const prerender = false` (the `404.html` SPA shell handles routing at runtime)
- Search filters across title, description, tags, and playlist names
- Dates go through `src/lib/dates.ts`: `videoDate` is a calendar day stored as midnight UTC and must be formatted in UTC; `uploadDate` is shown in local time
- `npm run sample-data` (`scripts/make-sample-data.mjs`) writes a made-up library to `static/sample/` (gitignored); `VITE_VIDEOS_PATH` points the store at it
- The root of the domain is only a picture (`scripts/root-pages.mjs`: front page, `404.html`, and a service worker that removes the one from when the gallery was at `/`). The sites' paths are secrets that stand in for a login: the real ones are in the private `catalog/site_paths.json` (`{site id: path}`); `/family`, `/hirt`, `/work` and so on in `SITES` and in these notes are only placeholders. **Never write a real path in this public repo, in anything the workflow prints, or in a file outside the site's own folder (only the base site may list the others).** The deploy deletes its `github-pages` artifact afterwards, because anyone signed in to GitHub could download it
- Share pages: `scripts/share-pages.mjs` writes `/v/<id>`, a standalone page per video with only its own details, for the Share button. It must not link to, load or name anything else of the gallery. `vite.config.ts` serves the same pages in development
- Play on TV: the button on the video page (`PlayOnTv.svelte`, `src/lib/play-on-tv.ts`) and its plain-JavaScript copy on the share pages (`TV_SCRIPT` in `share-pages.mjs`; repeat changes in both) sends the video to a TV through `server/play-on-tv.php` (`TV_API` in `src/lib/tv-api.js`): to its YouTube app (12-digit code; YouTube's unofficial "Link with TV code" protocol) or to the gallery's own TV app (6-digit code; next item). The PHP file answers only the gallery's origin, and plays only videos that have a `/v/<id>` page there; the linked TVs are a list in the browser's localStorage (`linkedTv`; with one the video plays right away, with more the window asks which). The deploy does not publish it: upload it again after changing it. Tests: `php server/play-on-tv.test.php`. The real host's PHP has no mbstring. To try it locally: `GALLERY_ORIGIN=http://localhost:5173 php -S 127.0.0.1:8770 -t server` and `VITE_TV_API=http://127.0.0.1:8770/play-on-tv.php` in `gallery/.env.local`
- Phone to TV app: "Phone" in the left list of TV mode (`TvPhone.svelte`, `src/lib/tv-remote.svelte.ts`; again in `static/samsung-tv/app.js`) shows a 6-digit code. The TV makes a secret key (localStorage `tvKey`), and the phone remembers it as a TV whose `screenId` starts with `hirt-`. A TV that has a key keeps one `tv-wait` request open while the gallery is on the screen (the PHP holds it for 20 s) and tells what it plays with `tv-state`; after playing on such a TV the phone stays connected (`src/lib/tv-connection.svelte.ts`, localStorage `connectedTv`, 4 hours without use at most): `+layout.svelte` sends every video that is tapped to the TV, `TvBar.svelte` is the bar at the bottom of the phone, `TvPanel.svelte` the controls on a video's page, the TV button disconnects, and the TV shows a strip at the top (`TvConnected.svelte`; the PHP file keeps which phones are connected). The PHP keeps a small file per TV in the system's temporary folder, which may be lost at any time. Share pages only play. Reinstalling the TV app loses the key, so phones have to be linked again
- Reload from YouTube: a button at the bottom of the base site's sidebar (`ReloadVideos.svelte`, `src/lib/stores/reload.svelte.ts`), only in browsers where the owner saved a GitHub key on `/admin` (`ReloadSetup.svelte`; fine-grained, Actions: write on this repo only, kept in localStorage `githubKey`). It starts `deploy.yml`, follows the run and loads the new list
- Sites: the base site has every video except the work ones, and a switcher that shows any other site's videos in place (`?site=<id>`, remembered per tab). `/hirt/`, `/barton/` and `/cousins/` are picks of collections from the base site; `/work/` (and `/other/`) have the videos whose home site they are. The site with id `hirt` is called "Nana and Papa"; its id and address stay the same because the Samsung TV app opens that address. Each of those is self-contained under its own path, without a switcher or links to the others (`SITES` in `fetch/make_simple_video_list.py`; the first, `family`, is the base). They are not private from someone who guesses an address: there is no login
- Site membership: every video has one home site (`site` in the catalog, else tag `work` → `work`, else `family`) and is always on it, with all its collections. `catalog/site_collections.json` (`{collection id: [hirt|barton|cousins]}`, edited with `decide_sites.py`) adds collections, with all their videos, to the pick sites, which list only those. The pipeline writes `videos.json` (base site), `videos_<site>.json` (the rest) and `sites.json` (id, label, title, path, count, file)
- `npm run build:sites` (`scripts/build-sites.mjs`) builds the base site (`VITE_SITE_ID=main`) and each site that has videos into `gallery/build-sites/` with its own `BASE_PATH`, `VITE_SITE_ID` and `VITE_SITE_NAME`; this is what gets deployed. `--from-live <url>` builds from the deployed data instead of `../fetch`
- GitHub Pages allows one `404.html` per domain, so each site's SvelteKit fallback is published as `app-shell.html` and the generated root `404.html` loads the shell of the site named by the first part of the path. It holds no list of sites; old `/video/<id>` links go to `/v/<id>` and anything else to the front page. Internal links must use `base` from `$app/paths` (`{base}/video/...`) or they break under `/work/`
- `SiteSwitcher.svelte` (bottom of the sidebar, base site only) lists the sites from its own `sites.json` (only the base site has one). On the base site, a link to a video or collection it doesn't have switches to a site that does. A renamed collection keeps its old titles in `formerly` (collections.json), so `?collection=<old title>` still opens it
- Catalog: metadata YouTube has no field for lives in the private `megahirt/yt-gallery-catalog` repo (`catalog.json`, keyed by video ID), cloned to `fetch/catalog/` (gitignored; optional locally). `make_simple_video_list.py` copies only `CATALOG_FIELDS` (`site`, `people`, `places`, `summary`) into the published lists; a catalog `site` (`family`, `work` or `other`) overrides the tag rule. The deploy reads it with the read-only `CATALOG_DEPLOY_KEY` secret and sets `REQUIRE_CATALOG=1`, so a missing catalog counts as a failed fetch
- `static/samsung-tv/` is the TV mode again in plain JavaScript (no build step) for the Samsung TV app (`~/src/hirtfamily-videos-samsung-tv`), which opens `<site>/samsung-tv/`. 2018 Samsung TVs run Tizen 4.0 (about Chrome 56), too old for the SvelteKit build, so keep this code to what Chrome 56 runs (no CSS grid, `gap`, `aspect-ratio`, `inset`, optional chaining, object spread, `padStart`, scroll options). TV mode changes in `src/lib/components/tv/` should be repeated there
- The site is kept out of search engines: `noindex` meta tag in `app.html`, and `static/robots.txt` blocks `/videos.json` (pages stay crawlable so the `noindex` is seen)

### CI/CD

- **deploy.yml** is the only workflow. It runs daily, on manual trigger, and on push of a `v*` tag. Each run fetches from the YouTube API, builds every site with `npm run build:sites` and deploys `gallery/build-sites/` to GitHub Pages.
- Scheduled/manual runs build the **newest `v*` tag**, not `main` — gallery code (and the fetch scripts) only go live when a release is tagged. The `github-pages` environment allows `main` and `v*` refs.
- **Always tag a release on a new commit.** GitHub Pages identifies a deployment by the commit the workflow ran on, and a scheduled run on `main` deploys the newest tag's code under `main`'s commit. A tag placed on a commit that a scheduled run already deployed is silently ignored (the deploy reports success but the old site stays live; this happened to `v1.10`). Add a release commit first, then tag it.
- If the YouTube fetch fails, the run rebuilds from the data on the live site (`build:sites --from-live`, which needs the catalog for the base site's path; without it nothing is deployed) and then fails, so GitHub sends a failure email (usually an expired OAuth token: `uv run login.py`, then update the `YOUTUBE_TOKEN_JSON` secret).
- A keepalive step re-enables the workflow on each scheduled run so the schedule isn't disabled after 60 days without repo activity.

## Svelte 5 Patterns

- Use `$derived.by(() => { ... })` for multi-line derivations. Use `$derived(expr)` for simple expressions where `expr` is **NOT** a function — passing a function to `$derived` (without `.by`) is a common mistake.
- Module-level reactive stores in `.svelte.ts` files use a function-factory + getters pattern (state is hidden inside the factory; getters expose it reactively).
- Cross-component sharing: `setContext('key', store)` in `+layout.svelte`, `getContext<Type>('key')` in pages.

## Key Files

- `gallery/src/lib/config.ts` — `SITE_ID`, `SITE_NAME`, `SITE_SUBTITLE` (set per site at build time with `VITE_SITE_ID` / `VITE_SITE_NAME` / `VITE_SITE_SUBTITLE`)
- `gallery/src/lib/stores/videos.svelte.ts` — singleton video store
- `gallery/src/lib/components/Sidebar.svelte` — collections, sort, site switcher
- `gallery/scripts/build-sites.mjs` — multi-site build
- `gallery/src/lib/components/VideoCard.svelte` — `div[role="button"]` (NOT `<a>`), navigates to `/video/[id]`; shows thumbnail, title, date and duration only (tags and view counts live on the detail page)
- `gallery/src/lib/components/MemorySlot.svelte` — featured video at the top of the home page ("On this day" match on `videoDate`, otherwise a random pick); hidden while searching or filtering by collection
- `gallery/src/routes/video/[id]/+page.svelte` — detail page; previous/next and "More from" use the first collection with other videos, falling back to the same year
- `gallery/src/routes/video/[id]/+page.ts` — `export const prerender = false`

## E2E Tests (Playwright)

- Tests live in `gallery/tests/` (`gallery.spec.ts`, `share.spec.ts`, `root.spec.ts`, `views.spec.ts`, `tv.spec.ts`, `tv-collections.spec.ts` (also the Samsung page), `play-on-tv.spec.ts`, `tv-remote.spec.ts` (phone to TV app, both sides and the Samsung page), `reload.spec.ts`, `admin.spec.ts`).
- Card selector: `.grid [role="button"]` — cards are divs with `role="button"`, not `<a>` tags.
- `mockVideos` fixture type: `ReadonlyArray<object>` (accepts `sampleVideos`, empty `[]`, or mapped arrays).
- For empty playlists in fixtures: `const x: object[] = sampleVideos.map(v => ({...v, playlists: []}))` .
- Sidebar collections via `getByRole('button', { name: 'All Videos' })` / `name: 'Birthdays'`.
- The featured memory at the top of the home page picks a random video, so look up card titles inside the grid (`page.locator('.grid').getByText(...)`), not page-wide.
- `birthdayVid2` is in both the Birthdays and Vacations playlists.

## Project Management

How issues get tracked is documented in [PROJECT_MANAGEMENT.md](PROJECT_MANAGEMENT.md). TL;DR: I file/list/triage GitHub issues for the user via `gh`; the user does not use the GitHub web UI for issue management.

## Sensitive Files (gitignored)

`client_secret.json`, `token.json`, `token_write.json`, `videos_full.json`, `playlists_full.json`, `videos.json` — never commit these.
`gallery/static/videos.json` — local dev sample, also gitignored.
`recording_dates.csv`, `tags.csv` — generated by export scripts, also gitignored.
