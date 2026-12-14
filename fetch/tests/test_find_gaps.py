import find_gaps as fg

ID_A, ID_B = "aaaaaaaaaaa", "bbbbbbbbbbb"


def video(video_id, title, duration, privacy="public"):
    return {"id": video_id, "snippet": {"title": title, "publishedAt": "2023-05-01T00:00:00Z"},
            "contentDetails": {"duration": duration}, "status": {"privacyStatus": privacy}}


def test_iso_seconds():
    assert fg.iso_seconds("PT9M44S") == 584
    assert fg.iso_seconds("PT1H2M3S") == 3723
    assert fg.iso_seconds("P1DT1S") == 86401
    assert fg.iso_seconds("PT0S") == 0
    assert fg.iso_seconds("") is None


def test_in_downloaded():
    assert fg.in_downloaded("2023/downloaded/x [aaaaaaaaaaa].mkv")
    assert not fg.in_downloaded("2023/downloaded.mkv")


def test_sides_treat_downloaded_copies_as_missing():
    files = {
        f"2023/downloaded/A [{ID_A}].mkv": {"size": 1, "youtube_id": ID_A},
        f"2023/B [{ID_B}].mp4": {"size": 2, "youtube_id": ID_B},
        "2023/clip.mp4": {"size": 3},
        "2023/downloaded/stray.mkv": {"size": 4},
    }
    videos = [video(ID_A, "A", "PT1S"), video(ID_B, "B", "PT1S"), video("ccccccccccc", "C", "PT1S", "private")]
    missing, loose = fg.sides(files, videos, {})
    assert [v["id"] for v in missing] == [ID_A]
    assert loose == ["2023/clip.mp4"]


def test_pair_up_by_length_then_title():
    videos = [video(ID_A, "Beach day with cousins", "PT2M5S"), video(ID_B, "Christmas morning 2023", "PT10M")]
    loose = ["2023/beach day.mp4", "2023/christmas morning.mp4", "2023/IMG_1.mp4"]
    lengths = {"2023/beach day.mp4": 125.9, "2023/christmas morning.mp4": 300.0, "2023/IMG_1.mp4": 125.2}
    pairs = fg.pair_up(videos, loose, lengths)
    # IMG_1 has the same length, but nothing else in common: chance.
    assert [(p[0], p[2]["id"], p[3]) for p in pairs] == [
        ("same length", ID_A, "2023/beach day.mp4"),
        ("similar title", ID_B, "2023/christmas morning.mp4"),
    ]


def test_known_lengths_need_the_same_size():
    files = {"a.mp4": {"size": 10}, "b.mp4": {"size": 20}}
    cache = {"a.mp4": {"size": 10, "seconds": 5}, "b.mp4": {"size": 21, "seconds": 6}, "gone.mp4": {"size": 1, "seconds": 1}}
    assert fg.known_lengths(files, cache) == {"a.mp4": 5}


def test_clock():
    assert fg.clock(65.7) == "1:05"
    assert fg.clock(3723) == "1:02:03"
    assert fg.clock(None) == "?"
