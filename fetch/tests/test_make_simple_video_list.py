"""
Unit tests for make_simple_video_list.py.

Run with: python3 -m pytest fetch/tests/ (from repo root)
         or: python3 -m pytest (from fetch/ directory)
"""

import json
import sys
from pathlib import Path

import pytest

# Add the fetch/ directory to the path so we can import the module under test
sys.path.insert(0, str(Path(__file__).parent.parent))

from make_simple_video_list import build_membership_lookup, simplify_video


# ---------------------------------------------------------------------------
# Helpers / shared fixtures
# ---------------------------------------------------------------------------

def make_membership(video_id, playlist_id, playlist_title):
    return {
        "video_id": video_id,
        "playlist_id": playlist_id,
        "playlist_title": playlist_title,
    }


def make_raw_video(
    video_id="vid1",
    title="Test Video",
    description="A test description",
    published_at="2024-01-15T10:00:00Z",
    tags=None,
    privacy_status="public",
    channel_id="UCchannel123",
    category_id="22",
    view_count="100",
    high_thumb=None,
    standard_thumb=None,
    recording_date=None,
):
    """Build a minimal raw YouTube API video resource."""
    thumbnails = {}
    if high_thumb is not None:
        thumbnails["high"] = high_thumb
    if standard_thumb is not None:
        thumbnails["standard"] = standard_thumb

    video = {
        "id": video_id,
        "snippet": {
            "title": title,
            "description": description,
            "publishedAt": published_at,
            "channelId": channel_id,
            "thumbnails": thumbnails,
        },
        "status": {
            "privacyStatus": privacy_status,
        },
        "statistics": {
            "viewCount": view_count,
        },
    }
    if tags is not None:
        video["snippet"]["tags"] = tags
    if category_id is not None:
        video["snippet"]["categoryId"] = category_id
    if recording_date is not None:
        video["recordingDetails"] = {"recordingDate": recording_date}

    return video


THUMB_HIGH = {"url": "https://i.ytimg.com/vi/vid1/hqdefault.jpg", "width": 480, "height": 360}
THUMB_STANDARD = {"url": "https://i.ytimg.com/vi/vid1/sddefault.jpg", "width": 640, "height": 480}


# ---------------------------------------------------------------------------
# Tests for build_membership_lookup
# ---------------------------------------------------------------------------

class TestBuildMembershipLookup:
    def test_empty_memberships(self):
        result = build_membership_lookup({"memberships": []})
        assert result == {}

    def test_single_membership(self):
        memberships = [make_membership("vid1", "PL1", "My Playlist")]
        result = build_membership_lookup({"memberships": memberships})
        assert result["vid1"] == [{"id": "PL1", "title": "My Playlist"}]

    def test_video_in_multiple_playlists(self):
        memberships = [
            make_membership("vid1", "PL1", "Playlist One"),
            make_membership("vid1", "PL2", "Playlist Two"),
        ]
        result = build_membership_lookup({"memberships": memberships})
        assert len(result["vid1"]) == 2
        assert {"id": "PL1", "title": "Playlist One"} in result["vid1"]
        assert {"id": "PL2", "title": "Playlist Two"} in result["vid1"]

    def test_multiple_videos_in_different_playlists(self):
        memberships = [
            make_membership("vid1", "PL1", "Playlist One"),
            make_membership("vid2", "PL2", "Playlist Two"),
        ]
        result = build_membership_lookup({"memberships": memberships})
        assert result["vid1"] == [{"id": "PL1", "title": "Playlist One"}]
        assert result["vid2"] == [{"id": "PL2", "title": "Playlist Two"}]

    def test_video_not_in_lookup_returns_empty_list(self):
        memberships = [make_membership("vid1", "PL1", "Playlist One")]
        result = build_membership_lookup({"memberships": memberships})
        # A video not in any playlist should not be in the lookup
        assert result.get("vid_missing") is None
        # The defaultdict behavior: accessing missing key returns []
        assert result["vid_missing"] == []

    def test_preserves_playlist_title(self):
        title = "Family & Friends — Summer 2024"
        memberships = [make_membership("vid1", "PL99", title)]
        result = build_membership_lookup({"memberships": memberships})
        assert result["vid1"][0]["title"] == title


# ---------------------------------------------------------------------------
# Tests for simplify_video
# ---------------------------------------------------------------------------

class TestSimplifyVideo:
    def test_full_data_produces_correct_output(self):
        raw = make_raw_video(
            video_id="abc123",
            title="My Great Video",
            description="A thorough description.",
            published_at="2024-03-01T14:00:00Z",
            tags=["tutorial", "python"],
            privacy_status="public",
            channel_id="UCxyz",
            category_id="28",
            view_count="4321",
            high_thumb=THUMB_HIGH,
            standard_thumb=THUMB_STANDARD,
        )
        lookup = {"abc123": [{"id": "PL1", "title": "Tech Talks"}]}

        result = simplify_video(raw, lookup)

        assert result["id"] == "abc123"
        assert result["url"] == "https://www.youtube.com/watch?v=abc123"
        assert result["title"] == "My Great Video"
        assert result["description"] == "A thorough description."
        assert result["uploadDate"] == "2024-03-01T14:00:00Z"
        assert result["videoDate"] is None
        assert result["tags"] == ["tutorial", "python"]
        assert result["privacyStatus"] == "public"
        assert result["thumbnails"]["high"] == THUMB_HIGH
        assert result["thumbnails"]["standard"] == THUMB_STANDARD
        assert result["channelId"] == "UCxyz"
        assert result["categoryId"] == "28"
        assert result["viewCount"] == "4321"
        assert result["playlists"] == [{"id": "PL1", "title": "Tech Talks"}]

    def test_video_date_populated_from_recording_date(self):
        raw = make_raw_video(recording_date="2023-12-25T08:00:00Z")
        result = simplify_video(raw, {})
        assert result["videoDate"] == "2023-12-25T08:00:00Z"

    def test_video_date_none_when_recording_details_absent(self):
        raw = make_raw_video()  # no recordingDetails key at all
        assert "recordingDetails" not in raw
        result = simplify_video(raw, {})
        assert result["videoDate"] is None

    def test_video_date_none_when_recording_date_absent_from_details(self):
        raw = make_raw_video()
        raw["recordingDetails"] = {}  # key present but recordingDate missing
        result = simplify_video(raw, {})
        assert result["videoDate"] is None

    def test_url_constructed_from_video_id(self):
        raw = make_raw_video(video_id="dQw4w9WgXcQ")
        result = simplify_video(raw, {})
        assert result["url"] == "https://www.youtube.com/watch?v=dQw4w9WgXcQ"

    def test_missing_tags_defaults_to_empty_list(self):
        raw = make_raw_video(tags=None)
        result = simplify_video(raw, {})
        assert result["tags"] == []

    def test_missing_statistics_view_count_defaults_to_zero(self):
        raw = make_raw_video()
        del raw["statistics"]
        result = simplify_video(raw, {})
        assert result["viewCount"] == "0"

    def test_zero_view_count_in_statistics(self):
        raw = make_raw_video(view_count="0")
        del raw["statistics"]["viewCount"]
        result = simplify_video(raw, {})
        assert result["viewCount"] == "0"

    def test_standard_thumbnail_used_when_present(self):
        raw = make_raw_video(high_thumb=THUMB_HIGH, standard_thumb=THUMB_STANDARD)
        result = simplify_video(raw, {})
        assert result["thumbnails"]["standard"] == THUMB_STANDARD
        assert result["thumbnails"]["high"] == THUMB_HIGH

    def test_standard_thumbnail_falls_back_to_high(self):
        """When standard thumbnail is absent, standard in output should be same as high."""
        raw = make_raw_video(high_thumb=THUMB_HIGH, standard_thumb=None)
        result = simplify_video(raw, {})
        assert result["thumbnails"]["high"] == THUMB_HIGH
        # standard falls back to high when not present
        assert result["thumbnails"]["standard"] == THUMB_HIGH

    def test_maxres_thumbnail_only_when_there_is_one(self):
        item = make_raw_video(high_thumb=THUMB_HIGH)
        assert "maxres" not in simplify_video(item, {})["thumbnails"]
        item["snippet"]["thumbnails"]["maxres"] = THUMB_HIGH
        assert simplify_video(item, {})["thumbnails"]["maxres"] == THUMB_HIGH

    def test_both_thumbnails_absent(self):
        raw = make_raw_video(high_thumb=None, standard_thumb=None)
        result = simplify_video(raw, {})
        assert result["thumbnails"]["high"] is None
        assert result["thumbnails"]["standard"] is None

    def test_no_playlists_returns_empty_list(self):
        raw = make_raw_video(video_id="lonely_vid")
        result = simplify_video(raw, {})
        assert result["playlists"] == []

    def test_playlists_attached_from_lookup(self):
        raw = make_raw_video(video_id="vid1")
        lookup = {
            "vid1": [
                {"id": "PLA", "title": "Alpha"},
                {"id": "PLB", "title": "Beta"},
            ]
        }
        result = simplify_video(raw, lookup)
        assert len(result["playlists"]) == 2
        assert {"id": "PLA", "title": "Alpha"} in result["playlists"]

    def test_privacy_status_preserved(self):
        for status in ("public", "unlisted", "private"):
            raw = make_raw_video(privacy_status=status)
            result = simplify_video(raw, {})
            assert result["privacyStatus"] == status

    def test_empty_description(self):
        raw = make_raw_video(description="")
        result = simplify_video(raw, {})
        assert result["description"] == ""

    def test_missing_description_defaults_to_empty_string(self):
        raw = make_raw_video()
        del raw["snippet"]["description"]
        result = simplify_video(raw, {})
        assert result["description"] == ""

    def test_category_id_none_when_absent(self):
        # make_raw_video(category_id=None) already omits the key from snippet
        raw = make_raw_video(category_id=None)
        assert "categoryId" not in raw["snippet"]
        result = simplify_video(raw, {})
        assert result["categoryId"] is None


# ---------------------------------------------------------------------------
# Integration-style test for main() using tmp_path
# ---------------------------------------------------------------------------

class TestMainIntegration:
    def test_main_reads_inputs_and_writes_outputs(self, tmp_path, monkeypatch):
        """main() should read videos_full.json + playlists_full.json,
        split public/private, and write both output files."""
        import make_simple_video_list as msl

        # Redirect all Path constants to tmp_path
        videos_full = [
            make_raw_video(video_id="pub1", privacy_status="public", high_thumb=THUMB_HIGH),
            make_raw_video(video_id="pub2", privacy_status="unlisted", high_thumb=THUMB_HIGH),
            make_raw_video(video_id="priv1", privacy_status="private", high_thumb=THUMB_HIGH),
        ]
        playlists_full = {
            "playlists": [],
            "memberships": [
                make_membership("pub1", "PL1", "My Playlist"),
            ],
        }

        videos_full_path = tmp_path / "videos_full.json"
        playlists_full_path = tmp_path / "playlists_full.json"
        output_path = tmp_path / "videos.json"
        private_path = tmp_path / "videos_private.json"

        videos_full_path.write_text(json.dumps(videos_full))
        playlists_full_path.write_text(json.dumps(playlists_full))

        monkeypatch.setattr(msl, "VIDEOS_FULL_FILE", videos_full_path)
        monkeypatch.setattr(msl, "PLAYLISTS_FULL_FILE", playlists_full_path)
        monkeypatch.setattr(msl, "OUTPUT_FILE", output_path)
        monkeypatch.setattr(msl, "PRIVATE_FILE", private_path)
        monkeypatch.setattr(msl, "SITES_FILE", tmp_path / "sites.json")
        monkeypatch.setattr(msl, "SITE_PATHS_FILE", tmp_path / "site_paths.json")

        msl.main()

        public_videos = json.loads(output_path.read_text())
        private_videos = json.loads(private_path.read_text())

        # public + unlisted → 2 videos in output
        assert len(public_videos) == 2
        assert all(v["privacyStatus"] != "private" for v in public_videos)

        # 1 private video
        assert len(private_videos) == 1
        assert private_videos[0]["privacyStatus"] == "private"

        # Playlist membership attached to pub1
        pub1 = next(v for v in public_videos if v["id"] == "pub1")
        assert pub1["playlists"] == [{"id": "PL1", "title": "My Playlist"}]

    def test_main_raises_if_videos_full_missing(self, tmp_path, monkeypatch):
        import make_simple_video_list as msl

        # Use the real filename so the error message contains "videos_full.json"
        monkeypatch.setattr(msl, "VIDEOS_FULL_FILE", tmp_path / "videos_full.json")
        monkeypatch.setattr(msl, "PLAYLISTS_FULL_FILE", tmp_path / "playlists_full.json")

        with pytest.raises(FileNotFoundError, match="videos_full.json"):
            msl.main()

    def test_main_raises_if_playlists_full_missing(self, tmp_path, monkeypatch):
        import make_simple_video_list as msl

        videos_full_path = tmp_path / "videos_full.json"
        videos_full_path.write_text("[]")

        monkeypatch.setattr(msl, "VIDEOS_FULL_FILE", videos_full_path)
        # Use the real filename so the error message contains "playlists_full.json"
        monkeypatch.setattr(msl, "PLAYLISTS_FULL_FILE", tmp_path / "playlists_full.json")

        with pytest.raises(FileNotFoundError, match="playlists_full.json"):
            msl.main()


# ---------------------------------------------------------------------------
# Tests for duration formatting
# ---------------------------------------------------------------------------

class TestDuration:
    def test_minutes_and_seconds(self):
        from make_simple_video_list import format_duration
        assert format_duration("PT4M7S") == "4:07"

    def test_seconds_only(self):
        from make_simple_video_list import format_duration
        assert format_duration("PT45S") == "0:45"

    def test_hours(self):
        from make_simple_video_list import format_duration
        assert format_duration("PT1H2M3S") == "1:02:03"
        assert format_duration("PT2H") == "2:00:00"

    def test_days_roll_into_hours(self):
        from make_simple_video_list import format_duration
        assert format_duration("P1DT1H") == "25:00:00"

    def test_missing_or_malformed_is_none(self):
        from make_simple_video_list import format_duration
        assert format_duration(None) is None
        assert format_duration("") is None
        assert format_duration("12:34") is None

    def test_simplify_video_includes_duration(self):
        raw = make_raw_video()
        raw["contentDetails"] = {"duration": "PT12M34S"}
        assert simplify_video(raw, {})["duration"] == "12:34"

    def test_simplify_video_duration_none_when_absent(self):
        raw = make_raw_video()
        raw.pop("contentDetails", None)
        assert simplify_video(raw, {})["duration"] is None


# ---------------------------------------------------------------------------
# Sites
# ---------------------------------------------------------------------------

class TestSites:
    def test_untagged_video_belongs_to_default_site(self):
        import make_simple_video_list as msl

        assert msl.site_for([]) == msl.DEFAULT_SITE
        assert msl.site_for(["family", "beach"]) == "family"

    def test_work_tag_moves_video_to_work_site(self):
        import make_simple_video_list as msl

        assert msl.site_for(["family", "work"]) == "work"

    def test_site_tags_are_case_insensitive(self):
        import make_simple_video_list as msl

        assert msl.site_for(["Work"]) == "work"

    def test_simplified_video_carries_its_site(self):
        import make_simple_video_list as msl

        video = msl.simplify_video(make_raw_video(tags=["work"], high_thumb=THUMB_HIGH), {})
        assert video["site"] == "work"

    def test_main_writes_one_file_per_site(self, tmp_path, monkeypatch):
        """Another site's videos must never end up in the default videos.json."""
        import make_simple_video_list as msl

        videos_full = [
            make_raw_video(video_id="fam1", tags=["family"], high_thumb=THUMB_HIGH),
            make_raw_video(video_id="work1", tags=["work"], high_thumb=THUMB_HIGH),
            make_raw_video(
                video_id="workpriv", tags=["work"], privacy_status="private", high_thumb=THUMB_HIGH
            ),
        ]
        (tmp_path / "videos_full.json").write_text(json.dumps(videos_full))
        (tmp_path / "playlists_full.json").write_text(
            json.dumps({"playlists": [], "memberships": []})
        )
        monkeypatch.setattr(msl, "VIDEOS_FULL_FILE", tmp_path / "videos_full.json")
        monkeypatch.setattr(msl, "PLAYLISTS_FULL_FILE", tmp_path / "playlists_full.json")
        monkeypatch.setattr(msl, "OUTPUT_FILE", tmp_path / "videos.json")
        monkeypatch.setattr(msl, "PRIVATE_FILE", tmp_path / "videos_private.json")
        monkeypatch.setattr(msl, "SITES_FILE", tmp_path / "sites.json")
        monkeypatch.setattr(msl, "SITE_PATHS_FILE", tmp_path / "site_paths.json")

        msl.main()

        family = json.loads((tmp_path / "videos.json").read_text())
        work = json.loads((tmp_path / "videos_work.json").read_text())
        assert [v["id"] for v in family] == ["fam1"]
        assert [v["id"] for v in work] == ["work1"]

        sites = {s["id"]: s for s in json.loads((tmp_path / "sites.json").read_text())}
        assert sites["family"]["count"] == 1 and sites["family"]["path"] == "/family"
        assert sites["work"]["count"] == 1 and sites["work"]["path"] == "/work"
        assert sites["work"]["file"] == "videos_work.json"
        assert sites["other"]["count"] == 0


# ---------------------------------------------------------------------------
# Catalog
# ---------------------------------------------------------------------------

class TestSitePaths:
    @pytest.fixture
    def paths_file(self, tmp_path, monkeypatch):
        import make_simple_video_list as msl

        monkeypatch.setattr(msl, "SITE_PATHS_FILE", tmp_path / "site_paths.json")
        monkeypatch.delenv("REQUIRE_CATALOG", raising=False)
        return tmp_path / "site_paths.json"

    def test_the_catalog_sets_the_private_path(self, paths_file):
        import make_simple_video_list as msl

        assert msl.site_paths()["family"] == "/family"
        paths_file.write_text('{"family": "/quiet-example-12"}')
        assert msl.site_paths()["family"] == "/quiet-example-12"
        assert msl.site_paths()["work"] == "/work"

    def test_the_deploy_needs_the_private_path(self, paths_file, monkeypatch):
        import make_simple_video_list as msl

        monkeypatch.setenv("REQUIRE_CATALOG", "1")
        with pytest.raises(ValueError, match="no path for the family site"):
            msl.site_paths()

    @pytest.mark.parametrize("paths", ['{"family": ""}', '{"family": "/v"}', '{"family": "/hirt"}', '{"nope": "/abc"}'])
    def test_bad_paths_are_refused_without_naming_them(self, paths_file, paths):
        import make_simple_video_list as msl

        paths_file.write_text(paths)
        with pytest.raises(ValueError) as error:
            msl.site_paths()
        assert "/hirt" not in str(error.value)


class TestCatalog:
    def test_missing_catalog_is_empty_locally(self, tmp_path, monkeypatch):
        import make_simple_video_list as msl

        monkeypatch.setattr(msl, "CATALOG_FILE", tmp_path / "catalog.json")
        monkeypatch.delenv("REQUIRE_CATALOG", raising=False)
        assert msl.load_catalog() == {}

    def test_missing_catalog_fails_when_required(self, tmp_path, monkeypatch):
        import make_simple_video_list as msl

        monkeypatch.setattr(msl, "CATALOG_FILE", tmp_path / "catalog.json")
        monkeypatch.setenv("REQUIRE_CATALOG", "1")
        with pytest.raises(FileNotFoundError, match="Catalog not found"):
            msl.load_catalog()

    def test_catalog_site_overrides_tag_rule(self):
        import make_simple_video_list as msl

        video = msl.simplify_video(make_raw_video(video_id="v1", tags=["work"]), {})
        assert msl.apply_catalog(video, {"v1": {"site": "family"}})["site"] == "family"

    def test_only_published_fields_are_copied(self):
        import make_simple_video_list as msl

        video = msl.simplify_video(make_raw_video(video_id="v1"), {})
        entry = {"people": ["Nana"], "summary": "A visit", "transcript": "private words"}
        result = msl.apply_catalog(video, {"v1": entry})
        assert result["people"] == ["Nana"]
        assert result["summary"] == "A visit"
        assert "transcript" not in result

    def test_video_without_catalog_entry_is_unchanged(self):
        import make_simple_video_list as msl

        video = msl.simplify_video(make_raw_video(video_id="v1"), {})
        assert msl.apply_catalog(dict(video), {"other": {"site": "work"}}) == video

    def test_unknown_site_in_catalog_fails(self, tmp_path, monkeypatch):
        import make_simple_video_list as msl

        (tmp_path / "videos_full.json").write_text(
            json.dumps([make_raw_video(video_id="v1", high_thumb=THUMB_HIGH)])
        )
        (tmp_path / "playlists_full.json").write_text(
            json.dumps({"playlists": [], "memberships": []})
        )
        (tmp_path / "catalog.json").write_text(json.dumps({"v1": {"site": "typo"}}))
        monkeypatch.setattr(msl, "VIDEOS_FULL_FILE", tmp_path / "videos_full.json")
        monkeypatch.setattr(msl, "PLAYLISTS_FULL_FILE", tmp_path / "playlists_full.json")
        monkeypatch.setattr(msl, "OUTPUT_FILE", tmp_path / "videos.json")
        monkeypatch.setattr(msl, "PRIVATE_FILE", tmp_path / "videos_private.json")
        monkeypatch.setattr(msl, "SITES_FILE", tmp_path / "sites.json")
        monkeypatch.setattr(msl, "SITE_PATHS_FILE", tmp_path / "site_paths.json")
        monkeypatch.setattr(msl, "CATALOG_FILE", tmp_path / "catalog.json")

        with pytest.raises(ValueError, match="unknown site"):
            msl.main()


class TestSitePlacement:
    videos = [{"id": "a", "site": "family"}, {"id": "b", "site": "family"}, {"id": "w", "site": "work"}]
    collections = [{"id": "nana", "videos": ["a"]}, {"id": "luis", "videos": ["a", "b"]},
                   {"id": "church", "videos": ["w", "b"]}]

    def sites(self, placement):
        from make_simple_video_list import sites_for_videos
        return sites_for_videos(self.videos, self.collections, placement)

    def test_without_placement_every_video_is_on_its_home_site(self):
        assert self.sites({}) == {"a": {"family"}, "b": {"family"}, "w": {"work"}}

    def test_a_collection_can_be_on_several_sites(self):
        assert self.sites({"nana": ["hirt", "cousins"]})["a"] == {"family", "hirt", "cousins"}

    def test_a_video_never_leaves_its_home_site(self):
        assert self.sites({"nana": ["hirt"], "luis": ["cousins"]})["a"] == {"family", "hirt", "cousins"}

    def test_a_placed_collection_brings_all_its_videos(self):
        assert self.sites({"church": ["hirt"]})["w"] == {"work", "hirt"}

    def test_home_lists_everything_and_a_pick_only_what_was_placed_there(self):
        from make_simple_video_list import video_for_site
        video = {"id": "a", "site": "family", "playlists": [{"id": "PL1"}, {"id": "c-nana"}, {"id": "c-luis"}]}
        placement = {"nana": ["hirt"]}
        ids = lambda site: [p["id"] for p in video_for_site(video, site, placement)["playlists"]]
        assert ids("hirt") == ["c-nana"]
        assert ids("family") == ["PL1", "c-nana", "c-luis"]
        assert len(video["playlists"]) == 3


class TestApplyCollections:
    def test_adds_collection_refs_in_order_and_drops_replaced_playlists(self):
        from make_simple_video_list import apply_collections
        videos = [
            {"id": "a", "playlists": [{"id": "PL1", "title": "Koh Lipe 2022"}, {"id": "PL2", "title": "Other"}]},
            {"id": "b", "playlists": []},
        ]
        collections = [{"id": "koh-lipe", "title": "Koh Lipe 2022", "kind": "trip", "description": "Islands.",
                        "videos": ["b", "a", "missing"], "replaces": ["Koh Lipe 2022"]}]
        apply_collections(videos, collections)
        assert videos[0]["playlists"] == [
            {"id": "PL2", "title": "Other"},
            {"id": "c-koh-lipe", "title": "Koh Lipe 2022", "kind": "trip", "description": "Islands.", "position": 1},
        ]
        assert videos[1]["playlists"][0]["position"] == 0


class TestApplyMetadata:
    def video(self, **kw):
        return {"id": "abc", "title": "old", "description": "family",
                "videoDate": "2009-01-01T00:00:00Z", **kw}

    def test_pending_entry_overrides_title_description_and_date(self):
        from make_simple_video_list import apply_metadata
        meta = {"abc": {"title": "New", "description": "Fun.", "date": "2009-07"}}
        v = apply_metadata(self.video(), meta, {}, {}, set())
        assert v["title"] == "New"
        assert v["description"] == "Fun."
        assert v["videoDate"] == "2009-07-01T00:00:00Z"
        assert v["date_precision"] == "month"

    def test_applied_entry_keeps_youtube_values_but_sets_precision(self):
        from make_simple_video_list import apply_metadata
        meta = {"abc": {"title": "New", "description": "Fun.", "date": "2009"}}
        applied = {"abc": {"title": "New", "description": "Fun.", "date": "2009"}}
        v = apply_metadata(self.video(title="Edited on YouTube"), meta, applied, {}, set())
        assert v["title"] == "Edited on YouTube"
        assert v["date_precision"] == "year"

    def test_only_corrections_with_a_date_settle_the_date(self, tmp_path, monkeypatch):
        import apply_metadata
        import make_simple_video_list as msl
        (tmp_path / "c.json").write_text(json.dumps({"a": {"title": "T"}, "b": {"date": "2013-08-13"}}))
        monkeypatch.setattr(apply_metadata, "CORRECTIONS_FILE", tmp_path / "c.json")
        assert msl.load_metadata()[2] == {"b"}

    def test_about_date_only_sorts(self):
        from make_simple_video_list import apply_metadata
        meta = {"abc": {"date": "2009", "date_about": "2009-08"}}
        for applied in ({}, {"abc": {"title": None, "description": None, "date": "2009"}}):
            v = apply_metadata(self.video(), meta, applied, {}, set())
            assert v["videoDate"] == "2009-08-01T00:00:00Z"
            assert v["date_precision"] == "year"
        meta["abc"]["date_about"] = "2010-08"  # disagrees with the date: ignored
        assert apply_metadata(self.video(), meta, {}, {}, set())["videoDate"] == "2009-01-01T00:00:00Z"

    def test_keep_flags_and_family_dates_are_respected(self):
        from make_simple_video_list import apply_metadata
        meta = {"abc": {"title": "New", "keep_title": True, "keep_description": True, "date": "2010"}}
        v = apply_metadata(self.video(), meta, {}, {"abc": {"date": "2009-01-01"}}, set())
        assert v["title"] == "old"
        assert v["description"] == "family"
        assert v["videoDate"] == "2009-01-01T00:00:00Z"
        assert "date_precision" not in v

    def test_year_only_upload_date_gets_year_precision(self):
        from make_simple_video_list import apply_metadata
        v = apply_metadata(self.video(), {}, {}, {}, {"abc"})
        assert v["date_precision"] == "year"
        v = apply_metadata(self.video(videoDate="2009-03-04T00:00:00Z"), {}, {}, {}, {"abc"})
        assert "date_precision" not in v
