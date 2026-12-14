import plan_local_names as pn


def test_iso_seconds():
    assert pn.iso_seconds("PT1H2M3S") == 3723
    assert pn.iso_seconds("") == 0


def test_similar_length():
    assert pn.similar_length(100, 101.5)
    assert pn.similar_length(1000, 1015)
    assert not pn.similar_length(100, 110)


def test_dhash_and_distance():
    flat = bytes([10] * 72)
    stripes = bytes([200 if col % 2 == 0 else 0 for _ in range(8) for col in range(9)])
    assert pn.dhash(flat) == 0
    assert pn.picture_distance([pn.dhash(stripes)], [pn.dhash(stripes)]) == 0
    assert pn.picture_distance([0, None], [0b111, 5]) == 3
    assert pn.picture_distance([None], [None]) == 64


def test_clean_title():
    assert pn.clean_title("Fruit of the Spirit： Goodness") == "Fruit of the Spirit - Goodness"
    assert pn.clean_title("Christmas Tree celebration 🎉") == "Christmas Tree celebration"
    assert pn.clean_title("Testimony - Chapel 2024-04-11", "2024-04-11") == "Testimony - Chapel"
    assert pn.clean_title("a/b: c?") == "a-b - c"
    assert pn.clean_title("   ") == "Untitled"
    assert pn.clean_title("G&amp;G - Christmas morning") == "G&G - Christmas morning"
    assert pn.clean_title("12 08 2024 Robin testimony", "2024-12-08") == "Robin testimony"
    assert pn.clean_title("Trip 12-08-2024", "2024-12-08") == "Trip"


def test_name_date_order():
    info = {"modified": "2023-03-05T10:00:00", "created": "2023-03-05T10:00:00"}
    video = {"title": "Trip", "uploadDate": "2023-03-10T00:00:00Z"}
    assert pn.name_date("2023/a.mp4", info, video) == ("2023-03-05", "file modified date")
    assert pn.name_date("2023/PXL_20230301_1.mp4", info, video) == ("2023-03-01", "file name")
    late = {"modified": "2024-06-01T00:00:00", "created": "2024-06-01T00:00:00"}
    assert pn.name_date("2023/a.mp4", late, video) == ("2023-03-10", "upload date")
    assert pn.name_date("2023/a.mp4", late, None)[1].startswith("file modified date (outside")


def test_new_name():
    assert pn.new_name("2023/lakes/day 1.MKV", "2023-03-01", "Summer Lakes Trip 2023 - Day 1", "abcdefghijk") == \
        "2023-03-01 Summer Lakes Trip 2023 - Day 1 [abcdefghijk].mkv"
    assert pn.new_name("2022/x.mp4", "2022-07-14", "Pool party") == "2022-07-14 Pool party.mp4"


def test_with_original():
    assert pn.with_original("Mega Super-muscles", "jet flying") == "Mega Super-muscles (jet flying)"
    assert pn.with_original("Charlotte bike tricks", "bike tricks - charlotte") == "Charlotte bike tricks"


def test_with_event():
    assert pn.with_event("2022/talent show/m.mp4", "Exploring water") == "2022 talent show - Exploring water"
    assert pn.with_event("2022/talent show/x.mp4", "In the jungle - talent night") == "In the jungle - talent night"
    assert pn.with_event("2022/x.mp4", "Beach") == "Beach"
    assert pn.with_event("2022/talent show/l.mp4", "Sam talent show 2022") == "2022 talent show - Sam"
    assert pn.with_event("2022/talent show/b.mp4", "Corn talent") == "2022 talent show - Corn talent"
    assert pn.with_event("2022/talent show/s.mp4", "Talent show - biking") == "2022 talent show - biking"
