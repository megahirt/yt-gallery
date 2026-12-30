<?php
// php server/play-on-tv.test.php — a stand-in answers for YouTube.
declare(strict_types=1);
require __DIR__ . '/play-on-tv.php';

const PAGES = 'https://gallery.test/v/';

class FakeYouTube
{
	public array $calls = [];

	public function __construct(
		private array $devices = [['type' => 'REMOTE_CONTROL', 'name' => 'Phone'], ['type' => 'LOUNGE_SCREEN', 'name' => 'Living room']],
		private ?string $token = 'tok',
		private array $replies = [],
	) {}

	private static function chunk(array $messages): string
	{
		$text = json_encode($messages) . "\n";
		return strlen($text) . "\n" . $text;
	}

	public function __invoke(string $url, ?array $form): array
	{
		if ($form === null) return [$url === PAGES . 'abcdefghijk' ? 200 : 404, ''];
		parse_str(parse_url($url, PHP_URL_QUERY) ?? '', $query);
		$this->calls[] = ['query' => $query, 'form' => $form];
		if (str_contains($url, 'get_screen')) {
			return $form['pairing_code'] === '123456789012'
				? [200, '{"screen":{"screenId":"s1","name":"Living room"}}'] : [404, ''];
		}
		if (str_contains($url, 'get_lounge_token_batch')) {
			return [200, json_encode(['screens' => $this->token ? [['loungeToken' => $this->token]] : []])];
		}
		if (isset($form['count'])) return [array_shift($this->replies) ?? 200, ''];
		return [200, self::chunk([[0, ['c', 'SID1', '', 8]], [1, ['S', 'G1']]])
			. self::chunk([[2, ['loungeStatus', ['devices' => json_encode($this->devices)]]]])];
	}

	public function commands(): array
	{
		return array_values(array_filter($this->calls, fn($c) => isset($c['form']['count'])));
	}
}

$failed = 0;
function same(string $what, mixed $expected, mixed $actual): void
{
	global $failed;
	$ok = $expected === $actual;
	if (!$ok) $failed++;
	echo $ok ? 'ok    ' : 'FAIL  ', $what, $ok ? '' : ': ' . json_encode($actual) . ' instead of ' . json_encode($expected), "\n";
}
function kind(callable $task): ?string
{
	try {
		$task();
	} catch (TvError $error) {
		return $error->kind;
	}
	return null;
}
$dir = sys_get_temp_dir() . '/tv-test-' . getmypid();
$relay = new Relay($dir, wait: 0.4, answerWithin: 0.5);
$play = fn(FakeYouTube $yt, mixed $video = 'abcdefghijk', mixed $screen = 's1') =>
	answer(['action' => 'play', 'screenId' => $screen, 'videoId' => $video], PAGES, $yt, $relay);
$pair = fn(mixed $code) => answer(['action' => 'pair', 'code' => $code], PAGES, new FakeYouTube(), $relay);

same('a code is accepted with spaces', ['screenId' => 's1', 'name' => 'Living room'], $pair('123 456 789 012'));
same('an unknown code', 'bad-code', kind(fn() => $pair('999999999999')));
same('a short code', 'bad-code', kind(fn() => $pair('123')));
same('a code that is not text', 'bad-code', kind(fn() => $pair(['1'])));
same('messages can span lines and chunks', [[0, ['a']], [1, ['b']]], parse_messages("9\n[[0,\n[\"a\"]]]\n10\n[[1,[\"b\"]]]\n"));

$yt = new FakeYouTube();
same('playing gives the name of the TV', ['name' => 'Living room'], $play($yt));
$sent = $yt->commands();
same('it plays, then turns autoplay off', ['setPlaylist', 'setAutoplayMode'], array_map(fn($c) => $c['form']['req0__sc'], $sent));
same('it plays that video', 'abcdefghijk', $sent[0]['form']['req0_videoId']);
same('it uses the joined session', ['SID1', 'G1', '2', 'tok'], array_map(fn($k) => $sent[0]['query'][$k], ['SID', 'gsessionid', 'AID', 'loungeIdToken']));

$yt = new FakeYouTube();
same('a video without a share page', 'bad-video', kind(fn() => $play($yt, 'zzzzzzzzzzz')));
same('an address instead of a video', 'bad-video', kind(fn() => $play($yt, '../../../ab')));
same('a line break after the video', 'bad-video', kind(fn() => $play($yt, "abcdefghijk\n")));
same('YouTube is not asked about those', [], $yt->calls);
same('the TV is off', 'tv-off', kind(fn() => $play(new FakeYouTube(devices: []))));
same('the TV is no longer linked', 'unlinked', kind(fn() => $play(new FakeYouTube(token: null))));
same('no TV given', 'unlinked', kind(fn() => $play(new FakeYouTube(), 'abcdefghijk', null)));
same('YouTube ends the session', 'youtube', kind(fn() => $play(new FakeYouTube(replies: [410]))));
same('autoplay staying on is no error', ['name' => 'Living room'], $play(new FakeYouTube(replies: [200, 500])));
same('an unknown request', 'bad-request', kind(fn() => answer([], PAGES, new FakeYouTube(), $relay)));

// ---------- TVs with the gallery's own app ----------
$ask = fn(array $request) => answer($request, PAGES, new FakeYouTube(), $relay);
$tv = str_repeat('ab', 16);
$screen = OWN_APP . $tv;
/** Runs $task while the TV, in a process of its own, takes what comes. */
$withTv = function (callable $task) use ($dir, $tv): array {
	$code = 'require $argv[1]; $r = new Relay($argv[2], wait: 0.4); $got = []; $all = []; $end = microtime(true) + 1.5;'
		. 'echo "ready\n"; while (microtime(true) < $end) { $c = $r->wait($argv[3], $got)["commands"]; $got = array_column($c, "id");'
		. 'foreach ($c as $one) { unset($one["id"]); $all[] = $one; } } echo json_encode($all);';
	$process = proc_open([PHP_BINARY, '-r', $code, '--', __DIR__ . '/play-on-tv.php', $dir, $tv], [1 => ['pipe', 'w']], $pipes);
	fgets($pipes[1]);
	usleep(100_000);
	$result = $task();
	$commands = json_decode(stream_get_contents($pipes[1]), true);
	proc_close($process);
	return [$result, $commands];
};

$code = $ask(['action' => 'tv-code', 'tv' => $tv])['code'];
same('a TV gets a code of six digits', 1, preg_match('/^\d{6}$/', $code));
same('the code links the TV', ['screenId' => $screen, 'name' => 'TV'], $pair(substr($code, 0, 3) . ' ' . substr($code, 3)));
same('the TV hears that it is linked', ['linked'], array_column($relay->wait($tv, [])['commands'], 'do'));
$new = $ask(['action' => 'tv-code', 'tv' => $tv])['code'];
same('a new code replaces the old one', 'bad-code', $new === $code ? 'bad-code' : kind(fn() => $pair($code)));
same('a TV without a proper key', 'unlinked', kind(fn() => $ask(['action' => 'tv-code', 'tv' => '../../x'])));
same('a control without a proper key', 'unlinked', kind(fn() => $ask(['action' => 'tv-status', 'screenId' => OWN_APP . '../x'])));

[$result, $commands] = $withTv(fn() => $play(new FakeYouTube(), 'abcdefghijk', $screen));
same('playing answers once the TV has it', ['name' => 'TV'], $result);
same('the TV gets each command once', [['do' => 'linked'], ['do' => 'play', 'videoId' => 'abcdefghijk']], $commands);
[, $commands] = $withTv(function () use ($ask, $screen) {
	$ask(['action' => 'tv-control', 'screenId' => $screen, 'do' => 'skip', 'by' => -10]);
	$ask(['action' => 'tv-control', 'screenId' => $screen, 'do' => 'queue', 'videoId' => 'abcdefghijk']);
	$ask(['action' => 'tv-control', 'screenId' => $screen, 'do' => 'seek', 'to' => 95.4]);
});
same('skipping, queueing and seeking', [['do' => 'skip', 'by' => -10], ['do' => 'queue', 'videoId' => 'abcdefghijk'], ['do' => 'seek', 'to' => 95]], $commands);
same('only videos with a share page', 'bad-video', kind(fn() => $play(new FakeYouTube(), 'zzzzzzzzzzz', $screen)));
same('nor queued', 'bad-video', kind(fn() => $ask(['action' => 'tv-control', 'screenId' => $screen, 'do' => 'queue', 'videoId' => 'zzzzzzzzzzz'])));
same('only known commands', 'bad-request', kind(fn() => $ask(['action' => 'tv-control', 'screenId' => $screen, 'do' => 'linked'])));
same('a TV that stopped asking', 'tv-off', kind(fn() => $play(new FakeYouTube(), 'abcdefghijk', $screen)));
same('what it missed is not played later', [], $relay->wait($tv, [])['commands']);
same('a TV that was never there', 'tv-off', kind(fn() => $play(new FakeYouTube(), 'abcdefghijk', OWN_APP . str_repeat('cd', 16))));

$ask(['action' => 'tv-state', 'tv' => $tv, 'state' => ['videoId' => 'abcdefghijk', 'title' => 'Beach', 'is' => 'playing', 'time' => 12.34, 'duration' => 60, 'queued' => 2, 'more' => 'x']]);
$status = $ask(['action' => 'tv-status', 'screenId' => $screen]);
same('a phone sees what is playing', [true, ['videoId' => 'abcdefghijk', 'title' => 'Beach', 'is' => 'playing', 'time' => 12.3, 'duration' => 60, 'queued' => 2]], json_decode(json_encode([$status['on'], $status['state']]), true));
$ask(['action' => 'tv-state', 'tv' => $tv, 'state' => ['videoId' => 'abcdefghijk', 'title' => str_repeat('é', 300)]]);
same('a long title is cut between letters', str_repeat('é', 200), $ask(['action' => 'tv-status', 'screenId' => $screen])['state']['title']);
same('the host has no mbstring', 0, preg_match('/\bmb_\w+\(/', file_get_contents(__DIR__ . '/play-on-tv.php')));
$ask(['action' => 'tv-state', 'tv' => $tv, 'state' => null]);
same('or that nothing is', null, $ask(['action' => 'tv-status', 'screenId' => $screen])['state']);

$phone = 'aabbccdd';
$shown = fn(?bool $shows) => $relay->wait($tv, [], $shows)['connected'];
same('no phone is connected', false, $shown(false));
$ask(['action' => 'tv-connect', 'screenId' => $screen, 'phone' => $phone]);
$start = microtime(true);
same('the TV hears at once that one is', [true, true], [$shown(false), microtime(true) - $start < 0.2]);
$start = microtime(true);
same('and then waits', [true, true], [$shown(true), microtime(true) - $start > 0.3]);
$ask(['action' => 'tv-disconnect', 'screenId' => $screen, 'phone' => $phone]);
same('until it disconnects', false, $shown(true));
$ask(['action' => 'tv-status', 'screenId' => $screen, 'phone' => $phone]);
same('asking what is on does not connect', false, $shown(false));
$withTv(fn() => $ask(['action' => 'play', 'screenId' => $screen, 'videoId' => 'abcdefghijk', 'phone' => $phone]));
same('playing does', true, $shown(false));
$file = glob("$dir/tv-*.json");
foreach ($file as $f) file_put_contents($f, str_replace('"p' . $phone . '":1', '"p' . $phone . '":0', file_get_contents($f)));
same('a phone that is gone for hours is not connected', false, $shown(true));

for ($i = 0; $i < 30; $i++) kind(fn() => $pair('000000'));
same('guessing codes is stopped', 'bad-code', kind(fn() => $pair($new)));
array_map(unlink(...), glob("$dir/*"));
rmdir($dir);

echo $failed ? "$failed failed\n" : "all passed\n";
exit($failed ? 1 : 0);
