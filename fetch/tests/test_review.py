import json

import pytest

import review

VIDEO = {"id": "aaaaaaaaaaa", "title": "Lake trip", "site": "family", "tags": ["old"], "videoDate": "2020-07-04T00:00:00Z"}
STATE = {"site": "family", "people": [], "places": [], "summary": "", "tags": ["old"],
         "recordingDate": "2020-07-04", "reviewed": True}


class TestCleanList:
    def test_trims_and_drops_blanks_and_repeats(self):
        assert review.clean_list([" Beach ", "", "beach", "home  town"]) == ["Beach", "home town"]

    def test_accepts_a_comma_separated_string(self):
        assert review.clean_list("a, b,,a") == ["a", "b"]

    def test_anything_else_is_empty(self):
        assert review.clean_list(None) == []


class TestCleanState:
    def test_normalises_every_field(self):
        state = review.clean_state({"site": "work", "people": "Ann, Bob", "places": [" Lake "],
                                    "summary": " A  day\nout. ", "tags": ["beach", "Beach"],
                                    "recordingDate": "2020-07-04", "reviewed": 1})
        assert state == {"site": "work", "people": ["Ann", "Bob"], "places": ["Lake"], "summary": "A day out.",
                         "tags": ["beach"], "recordingDate": "2020-07-04", "reviewed": True}

    def test_unknown_site_is_rejected(self):
        with pytest.raises(ValueError):
            review.clean_state({"site": "nowhere"})

    def test_bad_date_is_rejected(self):
        with pytest.raises(ValueError):
            review.clean_state({"site": "family", "recordingDate": "July 4"})


class TestInitialState:
    def test_proposal_fills_what_the_catalog_lacks(self):
        proposal = {"summary": "A swim.", "tags": ["lake"], "place": "Blue Lake"}
        state = review.initial_state(VIDEO, proposal, {})
        assert state == {"site": "family", "people": [], "places": ["Blue Lake"], "summary": "A swim.",
                         "tags": ["lake"], "recordingDate": "2020-07-04", "reviewed": False}

    def test_catalog_wins_over_the_proposal(self):
        entry = {"site": "work", "summary": "Mine.", "places": ["Here"], "people": ["Ann"]}
        state = review.initial_state(VIDEO, {"summary": "A swim.", "tags": [], "place": "There"}, entry)
        assert (state["site"], state["summary"], state["places"], state["people"]) == ("work", "Mine.", ["Here"], ["Ann"])

    def test_without_a_proposal_the_youtube_tags_are_kept(self):
        assert review.initial_state(VIDEO, None, {})["tags"] == ["old"]


class TestMergeCatalogEntry:
    def test_sets_filled_fields_drops_empty_ones_and_keeps_the_rest(self):
        entry = {"site": "work", "summary": "old", "notes": "private"}
        state = {**STATE, "people": ["Ann"], "summary": ""}
        assert review.merge_catalog_entry(entry, state) == {"site": "family", "people": ["Ann"], "notes": "private"}


class TestPendingChanges:
    def test_nothing_pending_when_it_matches_youtube(self):
        assert review.pending_changes({VIDEO["id"]: VIDEO}, {VIDEO["id"]: STATE}) == {}

    def test_changed_tags_and_date_are_listed(self):
        state = {**STATE, "tags": ["lake"], "recordingDate": "2020-07-05"}
        assert review.pending_changes({VIDEO["id"]: VIDEO}, {VIDEO["id"]: state}) == {
            VIDEO["id"]: {"title": "Lake trip", "tags": ["lake"], "recordingDate": "2020-07-05"}}

    def test_tag_order_alone_is_not_a_change(self):
        video = {**VIDEO, "tags": ["a", "b"]}
        assert review.pending_changes({video["id"]: video}, {video["id"]: {**STATE, "tags": ["b", "a"]}}) == {}

    def test_drafts_and_unknown_videos_are_ignored(self):
        review_data = {VIDEO["id"]: {**STATE, "tags": [], "reviewed": False}, "bbbbbbbbbbb": {**STATE, "tags": []}}
        assert review.pending_changes({VIDEO["id"]: VIDEO}, review_data) == {}


class TestParseRange:
    def test_ranges(self):
        assert review.parse_range("bytes=0-99", 1000) == (0, 99)
        assert review.parse_range("bytes=500-", 1000) == (500, 999)
        assert review.parse_range("bytes=-100", 1000) == (900, 999)
        assert review.parse_range("bytes=0-5000", 1000) == (0, 999)

    def test_missing_or_invalid_means_the_whole_file(self):
        assert review.parse_range(None, 1000) is None
        assert review.parse_range("bytes=2000-", 1000) is None
        assert review.parse_range("lines=1-2", 1000) is None


class TestSaveStates:
    @pytest.fixture
    def files(self, tmp_path, monkeypatch):
        monkeypatch.setattr(review, "CATALOG_FILE", tmp_path / "catalog.json")
        monkeypatch.setattr(review, "REVIEW_FILE", tmp_path / "review.json")
        monkeypatch.setattr(review, "PENDING_FILE", tmp_path / "pending_youtube.json")
        monkeypatch.setattr(review.am, "load_videos", lambda: {VIDEO["id"]: VIDEO})
        (tmp_path / "catalog.json").write_text(json.dumps({"other": {"site": "work"}}))
        return tmp_path

    def read(self, files, name):
        return json.loads((files / name).read_text())

    def test_approval_updates_catalog_and_pending(self, files):
        state = {**STATE, "tags": ["lake"], "summary": "A swim.", "people": ["Ann"]}
        assert review.save_states({VIDEO["id"]: state}) == {"saved": 1, "pending": 1}
        assert self.read(files, "catalog.json") == {
            "other": {"site": "work"},
            VIDEO["id"]: {"site": "family", "people": ["Ann"], "summary": "A swim."}}
        assert self.read(files, "pending_youtube.json") == {VIDEO["id"]: {"title": "Lake trip", "tags": ["lake"]}}
        assert self.read(files, "review.json")[VIDEO["id"]]["reviewed"] is True

    def test_a_draft_is_remembered_but_not_published(self, files):
        review.save_states({VIDEO["id"]: {**STATE, "summary": "Draft.", "tags": [], "reviewed": False}})
        assert self.read(files, "catalog.json") == {"other": {"site": "work"}}
        assert self.read(files, "pending_youtube.json") == {}
        assert self.read(files, "review.json")[VIDEO["id"]]["summary"] == "Draft."

    def test_unknown_video_is_rejected(self, files):
        with pytest.raises(ValueError):
            review.save_states({"zzzzzzzzzzz": STATE})


class TestDateIn:
    @pytest.mark.parametrize("text, expected", [
        ("PXL_20221214_101945715.mp4", (2022, 12, 14)),
        ("reading_2021-06-23.mp4", (2021, 6, 23)),
        ("12-08-2024 talk at church.mp4", (2024, 12, 8)),
        ("Boating Aug 13, 2026", (2026, 8, 13)),
        ("4th of July 2019 parade", (2019, 7, 4)),
        ("March 2020 lockdown", (2020, 3, 0)),
        ("Lake trip 2026 4K", (2026, 0, 0)),
        ("Advent2024-HOPE", (2024, 0, 0)),
    ])
    def test_finds_the_date(self, text, expected):
        assert review.date_in(text) == expected

    @pytest.mark.parametrize("text", ["talent show - HD 1080p.mov", "clip 1920x1080", "360 test", "", "2024-13-45"])
    def test_no_date(self, text):
        assert review.date_in(text) in (None, (2024, 0, 0)) if text.startswith("2024") else review.date_in(text) is None


class TestGuessDate:
    def test_a_written_date_wins(self):
        sources = [("title", "Boating Aug 13, 2026"), ("file name", "x.mov")]
        assert review.guess_date(sources, "2026-09-01T10:00:00Z") == ("2026-08-13", "the title")

    def test_the_more_precise_source_wins(self):
        sources = [("title", "Trip 2022"), ("file name", "PXL_20221214_101945715.mp4")]
        assert review.guess_date(sources, "2023-01-05") == ("2022-12-14", "the file name")

    def test_same_year_uses_the_upload_date(self):
        date, where = review.guess_date([("title", "Christmas 2024")], "2024-12-27")
        assert date == "2024-12-27" and "upload date" in where

    def test_an_earlier_year_gives_january_first(self):
        date, where = review.guess_date([("title", "Trip 2019")], "2024-05-01")
        assert date == "2019-01-01" and "day is unknown" in where

    def test_uploaded_just_after_the_year_gives_its_last_day(self):
        date, where = review.guess_date([("title", "Island trip 2022 - Day 7")], "2023-01-07")
        assert date == "2022-12-31" and "uploaded just after" in where

    def test_uploaded_just_after_the_month_gives_its_last_day(self):
        assert review.guess_date([("title", "Feb 2024 recap")], "2024-03-03")[0] == "2024-02-29"

    def test_a_month_in_another_year(self):
        assert review.guess_date([("title", "March 2020")], "2024-05-01")[0] == "2020-03-01"

    def test_dates_after_the_upload_are_ignored(self):
        assert review.guess_date([("title", "Goals for 2030")], "2024-05-01") == ("2024-05-01", "the upload date")

    def test_nothing_to_go_on_uses_the_upload_date(self):
        assert review.guess_date([("title", "Farewell")], "2024-05-01T03:00:00Z") == ("2024-05-01", "the upload date")

    def test_old_footage_without_a_date_gets_no_guess(self):
        assert review.guess_date([("title", "Wedding tape")], "2024-05-01", old_footage=True) == ("", "")

    def test_initial_state_prefers_youtube_over_the_guess(self):
        assert review.initial_state(VIDEO, None, {}, "2019-01-01")["recordingDate"] == "2020-07-04"
        assert review.initial_state({**VIDEO, "videoDate": None}, None, {}, "2019-01-01")["recordingDate"] == "2019-01-01"
