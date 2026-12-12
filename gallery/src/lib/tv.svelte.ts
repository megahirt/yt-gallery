const TV_USER_AGENT = 'HirtVideosTV';
const STORAGE_KEY = 'tv';

/**
 * Decide whether the site should present itself as a TV app.
 * `?tv=1` / `?tv=0` are remembered in sessionStorage so the choice survives navigation.
 */
export function detectTV(): boolean {
	const param = new URLSearchParams(location.search).get('tv');
	try {
		if (param === '1') sessionStorage.setItem(STORAGE_KEY, '1');
		else if (param === '0') sessionStorage.removeItem(STORAGE_KEY);
	} catch {
		// sessionStorage can be unavailable; fall back to the URL alone.
	}
	if (param === '0') return false;
	if (param === '1') return true;
	if (navigator.userAgent.includes(TV_USER_AGENT)) return true;
	try {
		return sessionStorage.getItem(STORAGE_KEY) === '1';
	} catch {
		return false;
	}
}

// The site has ssr = false, so browser globals exist when this module loads.
export const tv = $state({ on: detectTV() });
