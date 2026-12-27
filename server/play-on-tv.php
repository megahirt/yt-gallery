<?php
// Plays a gallery video in the YouTube app on a TV: the server half of the
// "Play on TV" button (gallery/src/lib/components/PlayOnTv.svelte). The gallery
// is static and YouTube does not let other sites' pages call it, so this one
// file passes the requests on. It goes on any PHP 8 host with curl; the
// gallery finds it through TV_API in gallery/src/lib/config.ts.
//
// It speaks the protocol behind "Link with TV code". That is not public or
// supported and can change at any time. No YouTube account is involved.
//
// It answers only the gallery's own pages, plays only videos that have a share
// page there, and stores nothing: the visitor's browser remembers the TV.
//
//   POST {"action":"pair","code":"123 456 789 012"}           → {"screenId","name"}
//   POST {"action":"play","screenId":"…","videoId":"…"}       → {"name"}
//   Errors: {"code","message"}, with a message that can be shown.
declare(strict_types=1);

const LOUNGE = 'https://www.youtube.com/api/lounge';
const DEVICE_NAME = 'Hirt Videos';

/** An error whose message can be shown to the visitor. */
class TvError extends Exception
{
	public function __construct(public readonly string $kind, string $message)
	{
		parent::__construct($message);
	}
}

/** One request → [status, body]. A null $form asks only whether the page is there. */
function curl_fetch(string $url, ?array $form): array
{
	$curl = curl_init($url);
	curl_setopt_array($curl, [CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 10]
		+ ($form === null ? [CURLOPT_NOBODY => true] : [CURLOPT_POST => true, CURLOPT_POSTFIELDS => http_build_query($form)]));
	$body = curl_exec($curl);
	if ($body === false) throw new RuntimeException(curl_error($curl));
	return [curl_getinfo($curl, CURLINFO_RESPONSE_CODE), $body];
}

/** The code the TV shows under Settings → Link with TV code → the TV's lasting id. */
function pair_tv(string $code, callable $fetch): array
{
	$digits = preg_replace('/\D/', '', $code);
	if (strlen($digits) !== 12) throw new TvError('bad-code', 'The TV code has 12 digits.');
	[$status, $body] = $fetch(LOUNGE . '/pairing/get_screen', ['pairing_code' => $digits]);
	if ($status >= 500) throw new TvError('youtube', 'YouTube is not answering. Try again in a moment.');
	$screen = $status === 200 ? json_decode($body, true)['screen'] ?? null : null;
	if (empty($screen['screenId'])) {
		throw new TvError('bad-code', 'YouTube does not know this code. Check it, or get a new one on the TV.');
	}
	return ['screenId' => $screen['screenId'], 'name' => ($screen['name'] ?? '') ?: 'TV'];
}

/** The messages in an answer: a length on one line, then that much JSON, repeated. */
function parse_messages(string $text): array
{
	$messages = [];
	$json = '';
	foreach (explode("\n", $text) as $line) {
		if ($json === '' && preg_match('/^\d*$/', trim($line))) continue;
		$json .= $line;
		$part = json_decode($json, true);
		if (!is_array($part)) continue; // The JSON goes on in the next line.
		array_push($messages, ...$part);
		$json = '';
	}
	return $messages;
}

/** Join the TV's session. It must be on, with the YouTube app open. */
function connect_tv(string $screenId, callable $fetch): array
{
	[$status, $body] = $fetch(LOUNGE . '/pairing/get_lounge_token_batch', ['screen_ids' => $screenId]);
	if ($status >= 500) throw new TvError('youtube', 'YouTube is not answering. Try again in a moment.');
	$token = $status === 200 ? json_decode($body, true)['screens'][0]['loungeToken'] ?? null : null;
	if (!$token) throw new TvError('unlinked', 'This TV is no longer linked. Link it again with a new code.');

	$query = http_build_query(['RID' => 1, 'VER' => 8, 'CVER' => 1, 'auth_failure_option' => 'send_error']);
	[$status, $body] = $fetch(LOUNGE . "/bc/bind?$query", [
		'app' => 'web',
		'mdx-version' => 3,
		'name' => DEVICE_NAME,
		'id' => bin2hex(random_bytes(16)),
		'device' => 'REMOTE_CONTROL',
		'capabilities' => 'que,dsdtr,atp',
		'magnaKey' => 'cloudPairedDevice',
		'ui' => 'false',
		'theme' => 'cl',
		'loungeIdToken' => $token,
	]);
	if ($status !== 200) throw new TvError('youtube', "YouTube refused the connection ($status).");

	$session = ['token' => $token, 'sid' => null, 'gsession' => null, 'last' => 0];
	$tv = null;
	foreach (parse_messages($body) as [$id, $message]) {
		$session['last'] = $id;
		$value = $message[1] ?? null;
		if ($message[0] === 'c') $session['sid'] = $value;
		if ($message[0] === 'S') $session['gsession'] = $value;
		if ($message[0] === 'loungeStatus') {
			foreach (json_decode($value['devices'] ?? '[]', true) ?? [] as $device) {
				if (($device['type'] ?? '') === 'LOUNGE_SCREEN') $tv = $device;
			}
		}
	}
	if (!$session['sid'] || !$session['gsession']) {
		throw new TvError('youtube', 'YouTube gave an answer this page does not understand.');
	}
	if (!$tv) throw new TvError('tv-off', 'The TV is not answering. Turn it on and open the YouTube app.');
	return [$session, ($tv['name'] ?? '') ?: 'TV'];
}

/** Send the session's nth command → whether YouTube took it. */
function send_command(array $session, int $n, string $command, array $params, callable $fetch): bool
{
	$query = http_build_query([
		'name' => DEVICE_NAME,
		'loungeIdToken' => $session['token'],
		'SID' => $session['sid'],
		'AID' => $session['last'],
		'gsessionid' => $session['gsession'],
		'device' => 'REMOTE_CONTROL',
		'app' => 'youtube-desktop',
		'VER' => 8,
		'v' => 2,
		'RID' => $n + 1,
	]);
	$form = ['count' => 1, 'ofs' => $n, 'req0__sc' => $command];
	foreach ($params as $key => $value) $form["req0_$key"] = $value;
	return $fetch(LOUNGE . "/bc/bind?$query", $form)[0] === 200;
}

function play_on_tv(string $screenId, string $videoId, string $sharePages, callable $fetch): array
{
	if ($screenId === '') throw new TvError('unlinked', 'Link a TV first.');
	if (!preg_match('/^[\w-]{11}$/D', $videoId) || $fetch($sharePages . $videoId, null)[0] !== 200) {
		throw new TvError('bad-video', 'This video can’t be played on a TV.');
	}
	[$session, $name] = connect_tv($screenId, $fetch);
	if (!send_command($session, 1, 'setPlaylist', ['videoId' => $videoId], $fetch)) {
		throw new TvError('youtube', 'YouTube ended the connection. Try again.');
	}
	// Don't go on to a video YouTube picks when this one ends. The video is
	// already playing, so it is no error if this fails.
	try {
		send_command($session, 2, 'setAutoplayMode', ['autoplayMode' => 'DISABLED'], $fetch);
	} catch (RuntimeException) {
	}
	return ['name' => $name];
}

function answer(array $request, string $sharePages, callable $fetch): array
{
	$text = fn(string $key) => is_string($request[$key] ?? null) ? substr($request[$key], 0, 200) : '';
	return match ($text('action')) {
		'pair' => pair_tv($text('code'), $fetch),
		'play' => play_on_tv($text('screenId'), $text('videoId'), $sharePages, $fetch),
		default => throw new TvError('bad-request', 'Unknown request.'),
	};
}

function serve(): void
{
	ini_set('display_errors', '0');
	// The setting is only for trying it out on one's own computer.
	$site = getenv('GALLERY_ORIGIN') ?: 'https://video.hirtfamily.net';
	header('Content-Type: application/json');
	header('Cache-Control: no-store');
	header('Vary: Origin');
	$reply = function (int $status, array $value): void {
		http_response_code($status);
		echo json_encode($value, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
	};

	if (($_SERVER['HTTP_ORIGIN'] ?? '') !== $site) {
		$reply(403, ['code' => 'forbidden', 'message' => 'Only for the video gallery.']);
		return;
	}
	header("Access-Control-Allow-Origin: $site");
	if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
		header('Access-Control-Allow-Methods: POST');
		header('Access-Control-Allow-Headers: Content-Type');
		header('Access-Control-Max-Age: 86400');
		http_response_code(204);
		return;
	}
	if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
		$reply(405, ['code' => 'bad-request', 'message' => 'Unknown request.']);
		return;
	}
	try {
		$request = json_decode((string) file_get_contents('php://input', length: 5000), true);
		$reply(200, answer(is_array($request) ? $request : [], "$site/v/", curl_fetch(...)));
	} catch (TvError $error) {
		$reply(400, ['code' => $error->kind, 'message' => $error->getMessage()]);
	} catch (Throwable $error) {
		error_log('play-on-tv: ' . $error->getMessage());
		$reply(502, ['code' => 'failed', 'message' => 'Could not reach YouTube. Try again in a moment.']);
	}
}

// On the command line (the tests) the functions are only loaded.
if (PHP_SAPI !== 'cli') serve();
