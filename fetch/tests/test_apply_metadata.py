import datetime

import pytest

import apply_metadata as am


def test_precision_and_full_date():
    assert am.precision("2009") == "year"
    assert am.precision("2009-07") == "month"
    assert am.precision("2009-07-23") == "day"
    assert am.precision(None) is None
    assert am.full_date("2009") == "2009-01-01T00:00:00Z"
    assert am.full_date("2009-07") == "2009-07-01T00:00:00Z"
    assert am.full_date("2009-07-23") == "2009-07-23T00:00:00Z"
    with pytest.raises(ValueError):
        am.full_date("2009-02-30")


def test_clean_title_strips_angle_brackets_and_cuts_long_titles():
    assert am.clean_title("  A <b>bold</b>   day ") == "A bbold/b day"
    long = am.clean_title("x" * 150)
    assert len(long) == 100 and long.endswith("…")


def test_wanted_respects_keep_flags_and_family_dates():
    entry = {"title": "New", "description": "Fun", "date": "2010", "keep_title": True}
    assert am.wanted(entry, set(), "a") == (None, "Fun", "2010")
    assert am.wanted(entry, {"a"}, "a") == (None, "Fun", None)
    assert am.wanted({"title": "T", "keep_description": True}, set(), "b") == ("T", None, None)


def test_update_body_only_changes_what_is_asked():
    current = {"id": "a", "snippet": {"title": "Old", "description": "old", "categoryId": "22", "tags": ["x"]}}
    body = am.update_body(current, "New", None, "2009-07")
    assert body == {"id": "a",
                    "snippet": {"title": "New", "description": "old", "categoryId": "22", "tags": ["x"]},
                    "recordingDetails": {"recordingDate": "2009-07-01T00:00:00Z"}}
    assert "status" not in body
    assert "recordingDetails" not in am.update_body(current, None, "d", None)


def test_pending_skips_what_was_already_sent():
    metadata = {"a": {"title": "A", "description": "d"}, "b": {"title": "B", "description": "d"}}
    applied = {"a": {"title": "A", "description": "d", "date": None}}
    assert am.pending(metadata, applied, set()) == ["b"]


def test_seconds_until_reset_is_just_after_pacific_midnight():
    now = datetime.datetime(2026, 12, 25, 23, 0, tzinfo=am.PACIFIC)
    assert am.seconds_until_reset(now) == 70 * 60


def test_pending_holds_title_only_entries():
    from apply_metadata import pending
    meta = {"a": {"title": "A"}, "b": {"title": "B", "basis": "title only"}}
    assert pending(meta, {}, set()) == ["a"]
    assert pending(meta, {}, set(), include_unchecked=True) == ["a", "b"]
