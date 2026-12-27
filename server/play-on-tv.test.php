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
$play = fn(FakeYouTube $yt, mixed $video = 'abcdefghijk', mixed $screen = 's1') =>
	answer(['action' => 'play', 'screenId' => $screen, 'videoId' => $video], PAGES, $yt);
$pair = fn(mixed $code) => answer(['action' => 'pair', 'code' => $code], PAGES, new FakeYouTube());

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
same('an unknown request', 'bad-request', kind(fn() => answer([], PAGES, new FakeYouTube())));

echo $failed ? "$failed failed\n" : "all passed\n";
exit($failed ? 1 : 0);
