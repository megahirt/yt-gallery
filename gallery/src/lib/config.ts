import { PUBLIC_BUILD_VERSION } from '$env/static/public';
import { TV_API as DEFAULT_TV_API } from './tv-api.js';

// Each site is built from the same code (scripts/build-sites.mjs). The site's
// id, name and base path come from build-time env vars, and its videos from
// the videos.json the fetch pipeline writes for that site.
/** Which site this build is: its id in sites.json (see fetch/make_simple_video_list.py), or "main". */
export const SITE_ID: string = import.meta.env.VITE_SITE_ID || 'main';
/**
 * The main site, at the root of the domain, can show any site's videos. The
 * others are self-contained and never point to each other.
 */
export const IS_MAIN_SITE: boolean = SITE_ID === 'main';
export const SITE_NAME: string = import.meta.env.VITE_SITE_NAME || 'MegaHirt Gallery';
export const SITE_SUBTITLE: string = import.meta.env.VITE_SITE_SUBTITLE || 'Memories In Motion';
/** The release this was built from, such as "v1.30". */
export const VERSION: string = PUBLIC_BUILD_VERSION || 'dev';
/** Where "Play on TV" sends its requests (see tv-api.js). */
export const TV_API: string = import.meta.env.VITE_TV_API || DEFAULT_TV_API;
