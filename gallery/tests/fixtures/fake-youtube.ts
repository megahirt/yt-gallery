/**
 * A stand-in for the YouTube embed page. It sends nothing on its own, so
 * tests can drive the page with `page.clock`. `setState(n)` reports a player
 * state to the parent the way the real iframe API does.
 */
export const FAKE_YT = `<!doctype html>
<html><body style="margin:0;background:#000">
<script>
	window.setState = function (n) {
		parent.postMessage(JSON.stringify({ event: 'onStateChange', info: n, channel: 'widget' }), '*');
	};
</script>
</body></html>`;
