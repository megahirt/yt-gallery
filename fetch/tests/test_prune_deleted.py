import prune_deleted as pd


class TestStaleEntries:
    def test_lists_only_files_with_entries_of_missing_videos(self):
        catalogs = {"catalog.json": {"a": {}, "gone1": {}}, "review.json": {"a": {}}}
        assert pd.stale_entries(catalogs, {"a"}) == {"catalog.json": ["gone1"]}


class TestArchiveEntries:
    def test_moves_entries_and_keeps_earlier_archive(self):
        catalogs = {"catalog.json": {"a": {"site": "work"}, "x": {"site": "family"}},
                    "review.json": {"x": {"reviewed": True}}}
        stale = {"catalog.json": ["x"], "review.json": ["x"]}
        catalogs, deleted = pd.archive_entries(catalogs, stale, {"old": {"deleted": "2026-01-01"}}, "2026-11-17")
        assert catalogs == {"catalog.json": {"a": {"site": "work"}}, "review.json": {}}
        assert deleted == {
            "old": {"deleted": "2026-01-01"},
            "x": {"deleted": "2026-11-17", "catalog": {"site": "family"}, "review": {"reviewed": True}},
        }


class TestStaleFiles:
    def test_finds_files_of_missing_videos_only(self, tmp_path, monkeypatch):
        media, frames = tmp_path / "media", tmp_path / "frames"
        media.mkdir()
        frames.mkdir()
        for name in ["keepkeepkee.mp4", "gonegonegon.mp4", "notes.mp4"]:
            (media / name).write_text("")
        (frames / "gonegonegon.jpg").write_text("")
        monkeypatch.setattr(pd, "LOCAL_FILES", [(media, "{}.mp4"), (frames, "{}.jpg")])
        assert pd.stale_files({"keepkeepkee"}) == [media / "gonegonegon.mp4", frames / "gonegonegon.jpg"]
