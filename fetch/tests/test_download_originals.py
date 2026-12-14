import download_originals as do


def video(video_id, title, published, site_tags=None, privacy="unlisted"):
    return {"id": video_id, "snippet": {"title": title, "publishedAt": published, "tags": site_tags or []},
            "status": {"privacyStatus": privacy}}


def test_year_prefers_a_year_in_the_title():
    assert do.year_for(video("a", "Ironman 2007", "2023-11-06T00:00:00Z")) == "2007"
    assert do.year_for(video("a", "Beach day", "2023-11-06T00:00:00Z")) == "2023"


def test_wanted_skips_matched_private_and_other_sites():
    videos = [video("aaaaaaaaaaa", "x", "2024-01-01T00:00:00Z"),
              video("bbbbbbbbbbb", "y", "2023-01-01T00:00:00Z"),
              video("ccccccccccc", "z", "2023-01-01T00:00:00Z", privacy="private"),
              video("ddddddddddd", "w", "2023-01-01T00:00:00Z", site_tags=["work"])]
    local = {"files": {"2024/x.mp4": {"youtube_id": "aaaaaaaaaaa"}}}
    assert [v["id"] for v in do.wanted(videos, local, {})] == ["bbbbbbbbbbb"]


def test_file_stem_uses_the_date_and_a_clean_title():
    v = video("aaaaaaaaaaa", "Fruit of the Spirit: Goodness", "2024-06-13T00:00:00Z")
    assert do.file_stem(v, do.date_for(v)) == "2024-06-13 Fruit of the Spirit - Goodness [aaaaaaaaaaa]"


def test_finished_ignores_partial_files(tmp_path):
    (tmp_path / "x [aaaaaaaaaaa].f399.mp4").write_text("")
    (tmp_path / "x [aaaaaaaaaaa].mkv.part").write_text("")
    assert do.finished(tmp_path, "aaaaaaaaaaa") is None
    (tmp_path / "x [aaaaaaaaaaa].mkv").write_text("")
    assert do.finished(tmp_path, "aaaaaaaaaaa") == tmp_path / "x [aaaaaaaaaaa].mkv"
