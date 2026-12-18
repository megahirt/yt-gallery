/**
 * A stand-in for the YouTube embed page. It sends nothing on its own, so
 * tests can drive the page with `page.clock`. `setState(n)` reports a player
 * state to the parent the way the real iframe API does. Commands the page
 * sends to the player are kept in `window.received`.
 */
export const FAKE_YT = `<!doctype html>
<html><body style="margin:0;background:#000">
<script>
	window.received = [];
	window.addEventListener('message', function (e) {
		try { var m = JSON.parse(e.data); if (m.event === 'command') window.received.push(m); } catch (err) {}
	});
	// kind: 'onStateChange' (default), 'infoDelivery' or 'initialDelivery', as the real player sends.
	window.setState = function (n, kind) {
		kind = kind || 'onStateChange';
		var info = kind === 'onStateChange' ? n : { playerState: n, currentTime: 0 };
		parent.postMessage(JSON.stringify({ event: kind, info: info, channel: 'widget' }), '*');
	};
	// An infoDelivery with the position and length, as the real player sends while playing.
	window.setTime = function (t, d) {
		parent.postMessage(JSON.stringify({ event: 'infoDelivery', info: { currentTime: t, duration: d }, channel: 'widget' }), '*');
	};
</script>
</body></html>`;
