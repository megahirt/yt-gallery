import match_local_files as ml

ID_A, ID_B, ID_C, ID_D = "aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc", "ddddddddddd"


class TestNames:
    def test_id_in_name(self):
        assert ml.id_in_name("Day 1 [abc123XYZ_0].mp4") == "abc123XYZ_0"
        assert ml.id_in_name("Day 1 [short].mp4") is None
        assert ml.id_in_name("Day 1.mp4") is None

    def test_stem_drops_extension_and_id(self):
        assert ml.stem("Day 1 [abc123XYZ_0].mp4") == "Day 1"
        assert ml.stem("v1.2 final.mov") == "v1.2 final"

    def test_with_id(self):
        assert ml.with_id("Day 1.mp4", ID_A) == f"Day 1 [{ID_A}].mp4"
        assert ml.with_id("noext", ID_A) == f"noext [{ID_A}]"

    def test_normalise(self):
        assert ml.normalise("Anna's 12th  Birthday!") == "anna s 12th birthday"


class TestYears:
    def test_folder_year(self):
        assert ml.folder_year("2009 DVD/a.wmv") == 2009
        assert ml.folder_year("other/a.wmv") is None

    def test_years_agree(self):
        video = {"title": "Trip 2019", "uploadYear": 2021}
        assert ml.years_agree("2019/a.mp4", video)
        assert ml.years_agree("2021/a.mp4", video)
        assert not ml.years_agree("2015/a.mp4", video)
        assert ml.years_agree("other/a.mp4", video)


class TestMatchFiles:
    VIDEOS = {
        ID_A: {"title": "Beach day", "uploadYear": 2022},
        ID_B: {"title": "Christmas morning", "uploadYear": 2020},
        ID_C: {"title": "Sam 13th birthday party", "uploadYear": 2024},
        ID_D: {"title": "First flight", "uploadYear": 2023},
    }

    def test_each_kind_of_match(self):
        files = {
            f"2022/beach [{ID_A}].mp4": 1,
            "2020/xmas.mov": 500,
            "2024/IMG_0042.mp4": 7,
            "2008 DVD/first flight.wmv": 9,
        }
        matches = ml.match_files(files, self.VIDEOS, sizes={ID_B: 500}, names={ID_C: "img_0042.MP4"})
        assert matches == {
            f"2022/beach [{ID_A}].mp4": (ID_A, "id", 1.0),
            "2020/xmas.mov": (ID_B, "size", 1.0),
            "2024/IMG_0042.mp4": (ID_C, "name", 1.0),
            # The same name passes even though the years differ.
            "2008 DVD/first flight.wmv": (ID_D, "title", 1.0),
        }

    def test_title_match_needs_agreeing_years(self):
        matches = ml.match_files({"2011/Alex 3rd birthday party.mp4": 1}, self.VIDEOS, {}, {})
        assert matches == {}

    def test_an_ambiguous_size_is_not_a_match(self):
        files = {"2020/a.mov": 500, "2020/b.mov": 500}
        assert ml.match_files(files, {ID_B: {"title": "zzz", "uploadYear": 2020}}, {ID_B: 500}, {}) == {}

    def test_title_matches_are_one_to_one_best_first(self):
        videos = {ID_A: {"title": "Island day 1", "uploadYear": 2024},
                  ID_B: {"title": "Island day 2", "uploadYear": 2024}}
        matches = ml.match_files({"2024/Island day 1.mp4": 1}, videos, {}, {})
        assert matches == {"2024/Island day 1.mp4": (ID_A, "title", 1.0)}

    def test_folder_names_count_for_generic_file_names(self):
        videos = {ID_A: {"title": "Summer Lakes Trip 2023 - Day 1", "uploadYear": 2023},
                  ID_B: {"title": "Summer Lakes Trip 2023 - Day 2", "uploadYear": 2023}}
        files = {"2023/lakes/day 1.mkv": 1, "2023/lakes/day 2.mkv": 2}
        assert ml.match_files(files, videos, {}, {}) == {
            "2023/lakes/day 1.mkv": (ID_A, "title", 0.9), "2023/lakes/day 2.mkv": (ID_B, "title", 0.9)}

    def test_two_words_are_not_enough(self):
        videos = {ID_A: {"title": "Island Day 1", "uploadYear": 2024}}
        assert ml.match_files({"2024/day 1.mp4": 1}, videos, {}, {}) == {}

    def test_unknown_id_in_name_is_ignored(self):
        assert ml.match_files({f"2024/x [{ID_A}].mp4": 1}, {}, {}, {}) == {}


class TestSiteOf:
    def test_catalog_then_tags_then_default(self):
        video = {"id": ID_A, "snippet": {"tags": ["work"]}}
        assert ml.site_of(video, {ID_A: {"site": "other"}}) == "other"
        assert ml.site_of(video, {}) == "work"
        assert ml.site_of({"id": ID_A, "snippet": {}}, {}) == "family"


def test_size_tie_between_copies_goes_by_name():
    files = {"2009/a/clip.wmv": 100, "2009/b/clip copy.wmv": 100}
    videos = {"aaaaaaaaaaa": {"title": "clip", "uploadYear": 2026}}
    matches = ml.match_files(files, videos, {"aaaaaaaaaaa": 100}, {})
    assert matches["2009/a/clip.wmv"] == ("aaaaaaaaaaa", "size", 1.0)


def test_identical_copies_with_one_name_still_count_as_size():
    files = {"2009 DVD/x/clip.wmv": 100, "2009/clip.wmv": 100}
    videos = {"aaaaaaaaaaa": {"title": "clip", "uploadYear": 2026}}
    matches = ml.match_files(files, videos, {"aaaaaaaaaaa": 100}, {})
    assert list(matches.values()) == [("aaaaaaaaaaa", "size", 1.0)]


def test_the_copy_chosen_for_upload_wins_a_tie():
    files = {"2009/clip.wmv": 5, "2010/clip.wmv": 5}
    videos = {"aaaaaaaaaaa": {"title": "clip", "uploadYear": 2026}}
    matches = ml.match_files(files, videos, {"aaaaaaaaaaa": 5}, {"aaaaaaaaaaa": "clip.wmv"}, chosen={"2010/clip.wmv"})
    assert matches == {"2010/clip.wmv": ("aaaaaaaaaaa", "size", 1.0)}
