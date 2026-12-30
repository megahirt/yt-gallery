/**
 * Smooth scrolling that keeps up with a remote whose button is held down or
 * pressed quickly. The browser's own smooth scroll starts over from a
 * standstill at every press, so the page stays where it is until the presses
 * stop. This one only gets a new place to go to and never stops in between.
 */

// How quickly it closes in: about two thirds of the way in this many ms.
const PACE_MS = 80;
// The highlight stays on the screen: never further behind than this part of it.
const MAX_BEHIND = 0.35;

/** Where to scroll next, `ms` after being at `at` on the way to `to`. */
export function glideStep(at: number, to: number, ms: number, height: number): number {
	const behind = Math.max(-height * MAX_BEHIND, Math.min(height * MAX_BEHIND, to - at));
	const left = behind * Math.exp(-ms / PACE_MS);
	return Math.abs(left) < 0.5 ? to : to - left;
}

export function createGlide(box: HTMLElement) {
	let to = 0;
	let at = 0;
	let last = 0;
	let frame = 0;

	function step(now: number) {
		at = glideStep(at, to, Math.min(Math.max(now - last, 0), 50), box.clientHeight);
		last = now;
		box.scrollTop = at;
		frame = at === to ? 0 : requestAnimationFrame(step);
	}

	function stop() {
		cancelAnimationFrame(frame);
		frame = 0;
	}

	/** Brings the middle of `item` to the middle of the box. */
	function toMiddle(item: Element) {
		const a = item.getBoundingClientRect();
		const b = box.getBoundingClientRect();
		const middle = box.scrollTop + a.top + a.height / 2 - b.top - box.clientHeight / 2;
		to = Math.round(Math.max(0, Math.min(middle, box.scrollHeight - box.clientHeight)));
		if (frame) return;
		at = box.scrollTop;
		last = performance.now();
		frame = requestAnimationFrame(step);
	}

	return { toMiddle, stop };
}
