import datetime
from unittest.mock import MagicMock

import httplib2
import pytest
from googleapiclient.errors import HttpError

import upload_thumbnails as ut


@pytest.fixture
def folder(tmp_path, monkeypatch):
    for name, videos in (("primary", "ab"), ("later", "bc")):
        (tmp_path / name).mkdir()
        for video in videos:
            (tmp_path / name / f"{video}.jpg").write_bytes(f"{name}{video}".encode())
    monkeypatch.setattr(ut, "APPLIED_FILE", tmp_path / "applied.json")
    monkeypatch.setattr(ut, "save_original", lambda video_id, target: True)
    return tmp_path


def http_error(status, reason):
    return HttpError(httplib2.Response({"status": status}), reason)


def client(*effects):
    youtube = MagicMock()
    youtube.thumbnails().set().execute.side_effect = list(effects)
    return youtube


def test_pending_prefers_primary_and_sends_changed_pictures_again(folder):
    todo = ut.pending(folder, {"a": {"sha": ut.digest(folder / "primary/a.jpg")}, "c": {"sha": "old"}})
    assert [(i, p.parent.name) for i, p in todo] == [("b", "primary"), ("c", "later")]


def test_quota_stops_the_run_and_keeps_what_was_sent(folder):
    applied = {}
    result = ut.send_all(client({}, http_error(403, b"quotaExceeded")), ut.pending(folder, {}), applied, folder)
    assert result == (1, [], "quota")
    assert list(applied) == ["a"]


def test_youtubes_thumbnail_limit_stops_the_run_without_failures(folder):
    applied = {}
    youtube = client({}, http_error(429, b"uploadRateLimitExceeded"))
    assert ut.send_all(youtube, ut.pending(folder, {}), applied, folder) == (1, [], "limit")
    assert list(applied) == ["a"]


def test_retries_network_errors_and_goes_on_after_a_refusal(folder):
    applied = {}
    youtube = client(ConnectionResetError(), {}, http_error(404, b"videoNotFound"), {})
    result = ut.send_all(youtube, ut.pending(folder, {}), applied, folder, sleep=lambda s: None)
    assert result == (2, ["b"], None)
    assert set(applied) == {"a", "c"}


def test_nothing_is_replaced_without_a_copy_of_the_old_thumbnail(folder, monkeypatch):
    monkeypatch.setattr(ut, "save_original", lambda video_id, target: False)
    youtube = client()
    assert ut.send_all(youtube, ut.pending(folder, {}), {}, folder) == (0, ["a", "b", "c"], None)
    youtube.thumbnails().set().execute.assert_not_called()


def test_stops_when_the_first_few_all_fail(folder, monkeypatch):
    monkeypatch.setattr(ut, "MAX_FAILURES", 2)
    with pytest.raises(SystemExit):
        ut.send_all(client(*[http_error(403, b"forbidden")] * 3), ut.pending(folder, {}), {}, folder)


def test_sent_today_counts_from_midnight_pacific():
    now = datetime.datetime(2026, 12, 26, 1, 0, tzinfo=ut.PACIFIC)
    when = lambda hours: {"when": (now - datetime.timedelta(hours=hours)).astimezone().replace(tzinfo=None).isoformat()}
    assert ut.sent_today({"a": when(0.5), "b": when(2), "c": when(30)}, now) == 1
