/**
 * A stand-in for the YouTube embed page. It sends nothing on its own, so
 * tests can drive the page with `page.clock`. `setState(n)` reports a player
 * state to the parent the way the real iframe API does.
 */
export const FAKE_YT = `<!doctype html>
<html><body style="margin:0;background:#000">
<script>
	// kind: 'onStateChange' (default), 'infoDelivery' or 'initialDelivery', as the real player sends.
	window.setState = function (n, kind) {
		kind = kind || 'onStateChange';
		var info = kind === 'onStateChange' ? n : { playerState: n, currentTime: 0 };
		parent.postMessage(JSON.stringify({ event: kind, info: info, channel: 'widget' }), '*');
	};
</script>
</body></html>`;
