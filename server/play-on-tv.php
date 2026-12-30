<?php
// Plays a gallery video on a TV: the server half of the "Play on TV" button
// (gallery/src/lib/components/PlayOnTv.svelte). The gallery is static, so this
// one file passes the requests on. It goes on any PHP 8 host with curl; the
// gallery finds it through TV_API in gallery/src/lib/config.ts.
//
// There are two kinds of TV:
// - One with the YouTube app. This speaks the protocol behind "Link with TV
//   code", which is not public or supported and can change at any time. No
//   YouTube account is involved.
// - One that has the gallery's own TV app open (a screenId that starts with
//   "hirt-"; gallery/src/lib/tv-remote.svelte.ts and static/samsung-tv/app.js).
//   The TV asks here all the time whether there is something for it (tv-wait),
//   and a phone leaves commands for it.
//
// It answers only the gallery's own pages and plays only videos that have a
// share page there. The visitor's browser remembers the TV. For TVs with the
// gallery's app a small file each is kept in the system's temporary folder: what
// is playing and what a phone just asked for. Losing it does no harm.
//
//   POST {"action":"pair","code":"123 456 789 012"}           → {"screenId","name"}
//   POST {"action":"play","screenId":"…","videoId":"…"}       → {"name"}
//   Only for the gallery's app, from the phone:
//   POST {"action":"tv-control","screenId":"…","do":"…"}      → {} (do: see CONTROLS)
//   POST {"action":"tv-status","screenId":"…"}                → {"on","state","age"}
//   POST {"action":"tv-connect","screenId":"…","phone":"…"}   → {} (and tv-disconnect; "play" connects too)
//   and from the TV, whose "tv" is its own secret key:
//   POST {"action":"tv-code","tv":"…"}                        → {"code"}
//   POST {"action":"tv-wait","tv":"…","got":["…"],"connected":false}
//                                                             → {"commands":[{"id","do",…}],"connected"}
//   POST {"action":"tv-state","tv":"…","state":{…}}           → {}
//   Errors: {"code","message"}, with a message that can be shown.
declare(strict_types=1);

const LOUNGE = 'https://www.youtube.com/api/lounge';
const DEVICE_NAME = 'Hirt Videos';
/** Starts the screenId of a TV with the gallery's own app; its key follows. */
const OWN_APP = 'hirt-';
/** What a phone can ask for besides playing. "queue" has a videoId, "skip" has seconds in "by", "seek" in "to". */
const CONTROLS = ['pause', 'resume', 'skip', 'seek', 'next', 'queue'];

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

/** The 12 digits the TV shows under Settings → Link with TV code → the TV's lasting id. */
function pair_tv(string $digits, callable $fetch): array
{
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
	check_video($videoId, $sharePages, $fetch);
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

/** Passes commands from phones to the TVs that have the gallery's own app open. */
class Relay
{
	private const CODE_LASTS = 600;
	/** A phone that was not heard from for so long is not connected any more. */
	private const PHONE_LASTS = 4 * 3600;
	/** Wrong codes in that time, from everyone together, before no code is tried any more. */
	private const MAX_WRONG = 30;

	/**
	 * @param float $wait how long a TV's question is held open for a command
	 * @param float $answerWithin how long a TV gets to take a command
	 */
	public function __construct(
		private readonly string $dir,
		private readonly float $wait = 20,
		private readonly float $answerWithin = 6,
	) {
		if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) throw new RuntimeException("cannot make $dir");
	}

	/** Reads a file, lets $edit change its value, and writes it back, one at a time. */
	private function change(string $name, callable $edit): mixed
	{
		$file = fopen("$this->dir/$name.json", 'c+');
		if (!$file || !flock($file, LOCK_EX)) throw new RuntimeException("cannot open $name");
		try {
			$value = json_decode((string) stream_get_contents($file), true) ?: [];
			$result = $edit($value);
			ftruncate($file, 0);
			rewind($file);
			fwrite($file, json_encode($value, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE));
			return $result;
		} finally {
			fclose($file);
		}
	}

	private function read(string $name): array
	{
		$file = @fopen("$this->dir/$name.json", 'r');
		if (!$file) return [];
		flock($file, LOCK_SH);
		$value = json_decode((string) stream_get_contents($file), true);
		fclose($file);
		return is_array($value) ? $value : [];
	}

	/** The file of the TV with this key. Its name does not tell the key. */
	private static function fileOf(string $key): string
	{
		if (!preg_match('/^[0-9a-f]{32}$/D', $key)) throw new TvError('unlinked', 'Link the TV again with a new code.');
		return 'tv-' . hash('sha256', $key);
	}

	/** A TV shows a code, so that a phone can be linked to it. */
	public function code(string $key): array
	{
		self::fileOf($key);
		foreach (glob("$this->dir/tv-*.json") as $old) {
			if (filemtime($old) < time() - 86400) @unlink($old);
		}
		return ['code' => $this->change('codes', function (array &$all) use ($key) {
			$codes = array_filter($all['codes'] ?? [], fn($c) => $c['until'] > time() && $c['tv'] !== $key);
			do $code = 'c' . random_int(100000, 999999); while (isset($codes[$code]));
			$codes[$code] = ['tv' => $key, 'until' => time() + self::CODE_LASTS];
			$all['codes'] = $codes;
			return substr($code, 1);
		})];
	}

	/** A phone typed a TV's code → what it remembers the TV by. */
	public function pair(string $digits): array
	{
		$key = $this->change('codes', function (array &$all) use ($digits) {
			if (($all['wrongUntil'] ?? 0) < time()) {
				$all['wrong'] = 0;
				$all['wrongUntil'] = time() + self::CODE_LASTS;
			}
			if ($all['wrong'] >= self::MAX_WRONG) return false;
			$code = $all['codes']["c$digits"] ?? null;
			if ($code && $code['until'] > time()) return $code['tv'];
			$all['wrong']++;
			return null;
		});
		if ($key === false) throw new TvError('bad-code', 'Too many wrong codes. Try again in ten minutes.');
		if (!$key) throw new TvError('bad-code', 'No TV shows this code. Check it, or get a new one on the TV.');
		$this->leave($key, ['do' => 'linked']);
		return ['screenId' => OWN_APP . $key, 'name' => 'TV'];
	}

	private function leave(string $key, array $command): string
	{
		$command += ['id' => bin2hex(random_bytes(6)), 'at' => time()];
		$this->change(self::fileOf($key), function (array &$tv) use ($command) {
			$tv['commands'][] = $command;
		});
		return $command['id'];
	}

	/** Ask the TV to do something, and see that it takes it. */
	public function send(string $key, array $command): void
	{
		$name = self::fileOf($key);
		$off = new TvError('tv-off', 'The TV is not answering. Turn it on and open Hirt Videos.');
		if (!$this->isOn($this->read($name))) throw $off;
		$id = $this->leave($key, $command);
		$until = microtime(true) + $this->answerWithin;
		do {
			usleep(100_000);
			$waiting = in_array($id, array_column($this->read($name)['commands'] ?? [], 'id'), true);
			if (!$waiting) return;
		} while (microtime(true) < $until);
		// Nobody wants it to start by itself later on.
		$this->change($name, function (array &$tv) use ($id) {
			$tv['commands'] = array_values(array_filter($tv['commands'] ?? [], fn($c) => $c['id'] !== $id));
		});
		throw $off;
	}

	private function isOn(array $tv): bool
	{
		return ($tv['seen'] ?? 0) > microtime(true) - $this->wait - 10;
	}

	/** A phone connects to the TV, which shows that, until it disconnects. */
	public function connect(string $key, string $phone, bool $connect = true): void
	{
		if (!preg_match('/^[0-9a-f]{8,32}$/D', $phone)) return;
		$this->change(self::fileOf($key), function (array &$tv) use ($phone, $connect) {
			unset($tv['phones']["p$phone"]);
			if ($connect) $tv['phones'] = array_slice($tv['phones'] ?? [], -19, null, true) + ["p$phone" => time()];
		});
	}

	/** A connected phone is still there. */
	public function heardFrom(string $key, string $phone): void
	{
		$name = self::fileOf($key);
		// Not at every question, which would write the file all the time.
		if (time() - ($this->read($name)['phones']["p$phone"] ?? time()) < 60) return;
		$this->change($name, function (array &$tv) use ($phone) {
			if (isset($tv['phones']["p$phone"])) $tv['phones']["p$phone"] = time();
		});
	}

	private static function isConnected(array $tv): bool
	{
		return max([0, ...array_values($tv['phones'] ?? [])]) > time() - self::PHONE_LASTS;
	}

	/**
	 * A TV asks for commands, and says which ones it got and whether it shows
	 * that a phone is connected. Answers once there is something new.
	 */
	public function wait(string $key, array $got, ?bool $shows = null): array
	{
		$name = self::fileOf($key);
		$me = bin2hex(random_bytes(6));
		$until = microtime(true) + $this->wait;
		$this->change($name, function (array &$tv) use ($me, $got) {
			$tv['seen'] = microtime(true);
			$tv['asking'] = $me;
			$tv['commands'] = array_values(array_filter(
				$tv['commands'] ?? [],
				fn($c) => !in_array($c['id'], $got, true) && $c['at'] > time() - 30
			));
		});
		do {
			$tv = $this->read($name);
			$connected = self::isConnected($tv);
			if (!empty($tv['commands']) || ($shows !== null && $shows !== $connected)) break;
			// The TV has asked again, so nobody is listening here any more.
			if (($tv['asking'] ?? '') !== $me) break;
			usleep(200_000);
		} while (microtime(true) < $until);
		return [
			'commands' => array_map(fn($c) => array_diff_key($c, ['at' => 0]), $tv['commands'] ?? []),
			'connected' => $connected,
		];
	}

	/** A TV says what it is playing (null: nothing), for the phones to show. */
	public function setState(string $key, mixed $state): array
	{
		$clean = null;
		if (is_array($state) && is_video($state['videoId'] ?? null)) {
			$number = fn(string $k) => is_numeric($state[$k] ?? null) ? max(0, round((float) $state[$k], 1)) : 0;
			$clean = [
				'videoId' => $state['videoId'],
				'title' => is_string($state['title'] ?? null) && preg_match('/^.{0,200}/us', $state['title'], $start) ? $start[0] : '',
				'is' => in_array($state['is'] ?? '', ['playing', 'paused', 'ended'], true) ? $state['is'] : 'loading',
				'time' => $number('time'),
				'duration' => $number('duration'),
				'queued' => (int) $number('queued'),
			];
		}
		$this->change(self::fileOf($key), function (array &$tv) use ($clean) {
			$tv['state'] = $clean;
			$tv['stateAt'] = microtime(true);
		});
		return [];
	}

	/** Whether the TV is there, what it plays, and how many seconds ago it said so. */
	public function status(string $key): array
	{
		$tv = $this->read(self::fileOf($key));
		$on = $this->isOn($tv);
		return [
			'on' => $on,
			'state' => $on ? $tv['state'] ?? null : null,
			'age' => round(microtime(true) - ($tv['stateAt'] ?? microtime(true)), 1),
		];
	}
}

function is_video(mixed $id): bool
{
	return is_string($id) && preg_match('/^[\w-]{11}$/D', $id);
}

/** The key of a TV with the gallery's own app; null if it is another one. */
function own_app(string $screenId): ?string
{
	return str_starts_with($screenId, OWN_APP) ? substr($screenId, strlen(OWN_APP)) : null;
}

function check_video(string $videoId, string $sharePages, callable $fetch): void
{
	if (!is_video($videoId) || $fetch($sharePages . $videoId, null)[0] !== 200) {
		throw new TvError('bad-video', 'This video can’t be played on a TV.');
	}
}

function pair(string $code, callable $fetch, Relay $relay): array
{
	$digits = preg_replace('/\D/', '', $code);
	return match (strlen($digits)) {
		6 => $relay->pair($digits),
		12 => pair_tv($digits, $fetch),
		default => throw new TvError('bad-code', 'This is not the whole code. Check it on the TV.'),
	};
}

function play(string $screenId, string $videoId, string $phone, string $sharePages, callable $fetch, Relay $relay): array
{
	$key = own_app($screenId);
	if ($key === null) return play_on_tv($screenId, $videoId, $sharePages, $fetch);
	check_video($videoId, $sharePages, $fetch);
	$relay->send($key, ['do' => 'play', 'videoId' => $videoId]);
	$relay->connect($key, $phone);
	return ['name' => 'TV'];
}

function control(string $screenId, string $do, array $request, string $sharePages, callable $fetch, Relay $relay): array
{
	$key = own_app($screenId);
	if ($key === null || !in_array($do, CONTROLS, true)) throw new TvError('bad-request', 'Unknown request.');
	$command = ['do' => $do];
	if ($do === 'queue') {
		$command['videoId'] = is_string($request['videoId'] ?? null) ? $request['videoId'] : '';
		check_video($command['videoId'], $sharePages, $fetch);
	}
	if ($do === 'skip') $command['by'] = max(-600, min(600, (int) (is_numeric($request['by'] ?? null) ? $request['by'] : 0)));
	if ($do === 'seek') $command['to'] = max(0, min(86400, (int) (is_numeric($request['to'] ?? null) ? $request['to'] : 0)));
	$relay->send($key, $command);
	return [];
}

function connect(string $screenId, string $phone, bool $connect, Relay $relay): array
{
	$relay->connect(own_app($screenId) ?? '', $phone, $connect);
	return [];
}

function status(string $screenId, string $phone, Relay $relay): array
{
	$key = own_app($screenId) ?? '';
	$relay->heardFrom($key, $phone);
	return $relay->status($key);
}

function answer(array $request, string $sharePages, callable $fetch, Relay $relay): array
{
	$text = fn(string $key) => is_string($request[$key] ?? null) ? substr($request[$key], 0, 200) : '';
	return match ($text('action')) {
		'pair' => pair($text('code'), $fetch, $relay),
		'play' => play($text('screenId'), $text('videoId'), $text('phone'), $sharePages, $fetch, $relay),
		'tv-control' => control($text('screenId'), $text('do'), $request, $sharePages, $fetch, $relay),
		'tv-status' => status($text('screenId'), $text('phone'), $relay),
		'tv-connect' => connect($text('screenId'), $text('phone'), true, $relay),
		'tv-disconnect' => connect($text('screenId'), $text('phone'), false, $relay),
		'tv-code' => $relay->code($text('tv')),
		'tv-wait' => $relay->wait($text('tv'), is_array($request['got'] ?? null) ? $request['got'] : [], is_bool($request['connected'] ?? null) ? $request['connected'] : null),
		'tv-state' => $relay->setState($text('tv'), $request['state'] ?? null),
		default => throw new TvError('bad-request', 'Unknown request.'),
	};
}

function serve(): void
{
	ini_set('display_errors', '0');
	set_time_limit(60); // A TV's question is held open for 20 seconds.
	// The setting is only for trying it out on one's own computer.
	$site = getenv('GALLERY_ORIGIN') ?: 'https://video.hirtfamily.net';
	header('Content-Type: application/json');
	header('Cache-Control: no-store');
	header('Vary: Origin');
	$reply = function (int $status, array|object $value): void {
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
		$relay = new Relay(sys_get_temp_dir() . '/hirt-videos-tv-' . substr(hash('sha256', __DIR__), 0, 12));
		// {} and not [] when there is nothing to say.
		$reply(200, (object) answer(is_array($request) ? $request : [], "$site/v/", curl_fetch(...), $relay));
	} catch (TvError $error) {
		$reply(400, ['code' => $error->kind, 'message' => $error->getMessage()]);
	} catch (Throwable $error) {
		error_log('play-on-tv: ' . $error->getMessage());
		$reply(502, ['code' => 'failed', 'message' => 'Could not reach the TV. Try again in a moment.']);
	}
}

// On the command line (the tests) the functions are only loaded.
if (PHP_SAPI !== 'cli') serve();
