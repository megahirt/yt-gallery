import set_upload_details as su


def test_tidy_title():
    assert su.tidy_title("2008 DVD/x/sam_waking_up_at_home.wmv") == "Sam waking up at home"
    assert su.tidy_title("2006/europe2006.wmv") == "Europe2006"


def test_recording_date_order():
    info = {"modified": "2008-09-05T10:00:00", "created": "2016-12-03T00:00:00"}
    assert su.recording_date("2008/party 2008-07-04.mp4", info) == ("2008-07-04", "file name")
    assert su.recording_date("2008/party.mp4", info) == ("2008-09-05", "file modified date")
    assert su.recording_date("2008/before baby sept 2008.avi", info) == ("2008-09-05", "file modified date")
    assert su.recording_date("2008/oct 2008 trip.avi", info)[0] == "2008-10-01"
    outside = {"modified": "2012-06-29T00:00:00", "created": "2016-12-03T00:00:00"}
    assert su.recording_date("2007/Christmas in town.wmv", outside) == ("2007-12-25", "Christmas in the name")
    assert su.recording_date("2002 wedding/x.mp4", outside) == ("2002-01-01", "folder year only: check")
    assert su.recording_date("other/x.mp4", {}) == ("", "unknown")
    assert su.recording_date("other/old tape.wmv", outside) == ("", "unknown")


def test_plan_only_takes_private_chosen_uploads():
    files = {"2008/a.wmv": {"youtube_id": "aaaaaaaaaaa", "match": "size", "modified": "2008-05-01"},
             "2008/b.wmv": {"youtube_id": "bbbbbbbbbbb", "match": "size"},
             "2008/c.wmv": {"youtube_id": "ccccccccccc", "match": "title"}}
    videos = {i: {"id": i, "snippet": {"title": "B" if i[0] == "b" else "x"}, "status": {"privacyStatus": p}}
              for i, p in (("aaaaaaaaaaa", "private"), ("bbbbbbbbbbb", "unlisted"), ("ccccccccccc", "private"))}
    decisions = {p: {"decision": "upload"} for p in files}
    rows = su.plan(files, decisions, videos)
    assert [(r["path"], r["recording_date"]) for r in rows] == [("2008/a.wmv", "2008-05-01")]


def test_update_body_keeps_what_it_does_not_change():
    current = {"snippet": {"title": "a", "categoryId": "22", "description": "d", "tags": ["t"], "channelId": "c"},
               "status": {"privacyStatus": "private", "license": "youtube", "embeddable": True, "uploadStatus": "processed"}}
    row = {"youtube_id": "aaaaaaaaaaa", "title": "New", "recording_date": "2008-05-01"}
    assert su.update_body(current, row) == {
        "id": "aaaaaaaaaaa",
        "snippet": {"title": "New", "categoryId": "22", "description": "d", "tags": ["t"]},
        "status": {"license": "youtube", "embeddable": True, "privacyStatus": "unlisted", "selfDeclaredMadeForKids": False},
        "recordingDetails": {"recordingDate": "2008-05-01T00:00:00Z"},
    }


def test_holidays_beat_file_dates():
    info = {"modified": "2008-12-24T00:00:00"}
    assert su.thanksgiving(2008).isoformat() == "2008-11-27"
    assert su.thanksgiving(2026).isoformat() == "2026-11-26"
    assert su.recording_date("2008 DVD/x/thanksgiving highlights.wmv", info) == ("2008-11-27", "Thanksgiving in the name")
    assert su.recording_date("2008/christmas morning.wmv", {"modified": "2008-12-20"}) == ("2008-12-25", "Christmas in the name")


def test_export_days_are_ignored():
    files = {f"2008 DVD/s{i % 4}/c{i}.wmv": {"modified": "2008-12-25T00:00:00"} for i in range(9)}
    files["2008 DVD/s1/real.wmv"] = {"modified": "2008-10-05T00:00:00"}
    files.update({f"2010/trip/c{i}.mp4": {"modified": "2010-07-01T00:00:00"} for i in range(12)})
    export = su.export_days(files)
    assert export == {("2008 DVD", "2008-12-25")}
    assert su.recording_date("2008 DVD/s1/c1.wmv", files["2008 DVD/s1/c1.wmv"], export) == \
        ("2008-01-01", "folder year only: check")
    assert su.recording_date("2008 DVD/s1/real.wmv", files["2008 DVD/s1/real.wmv"], export)[0] == "2008-10-05"
    assert su.recording_date("2010/trip/c1.mp4", files["2010/trip/c1.mp4"], export)[0] == "2010-07-01"


def test_fix_dates_takes_tidied_uploads_whose_date_changed():
    files = {"2008/a.wmv": {"youtube_id": "aaaaaaaaaaa", "match": "id", "modified": "2008-05-01"},
             "2008/b.wmv": {"youtube_id": "bbbbbbbbbbb", "match": "id", "modified": "2008-06-01"}}
    videos = {"aaaaaaaaaaa": {"id": "aaaaaaaaaaa", "snippet": {"title": "A"}, "status": {"privacyStatus": "unlisted"},
                              "recordingDetails": {"recordingDate": "2008-12-25T00:00:00Z"}},
              "bbbbbbbbbbb": {"id": "bbbbbbbbbbb", "snippet": {"title": "B"}, "status": {"privacyStatus": "unlisted"},
                              "recordingDetails": {"recordingDate": "2008-06-01T00:00:00Z"}}}
    decisions = {p: {"decision": "upload"} for p in files}
    rows = su.plan(files, decisions, videos, fix_dates=True)
    assert [(r["youtube_id"], r["title"], r["recording_date"]) for r in rows] == [("aaaaaaaaaaa", "A", "2008-05-01")]


def test_month_in_name():
    assert su.month_in("july09") == 7
    assert su.month_in("april09_1") == 4
    assert su.month_in("february2009_life") == 2
    assert su.month_in("sept 2008 before baby") == 9
    assert su.month_in("may09 highlights") == 5
    assert su.month_in("you may laugh") is None
    assert su.month_in("decorating the tree") is None
    assert su.month_in("marching band") is None
    info = {"modified": "2009-05-04T00:00:00"}
    assert su.recording_date("2009 DVD/x/april09_1.wmv", info) == ("2009-04-01", "month in the file name; the day is unknown")
    assert su.recording_date("2009 DVD/x/july09.wmv", {}) == ("2009-07-01", "month in the file name; the day is unknown")


def test_easter_and_seasons():
    assert su.easter(2009).isoformat() == "2009-04-12"
    assert su.easter(2024).isoformat() == "2024-03-31"
    assert su.recording_date("2009 DVD/x/easter09.wmv", {}) == ("2009-04-12", "Easter in the name")
    late = {"modified": "2009-11-05T00:00:00"}
    assert su.recording_date("2009 DVD/x/spring 2009 odds and ends.wmv", late) == \
        ("2009-04-01", "spring in the file name; the day is unknown")
    assert su.recording_date("2009 DVD/x/spring 2009 clips.wmv", {"modified": "2009-05-02"})[0] == "2009-05-02"
    assert su.season_in("visit_at_spring_hill") is None
    assert su.season_in("fall_leaves") == "fall" and su.season_in("waterfall") is None


def test_plan_includes_listed_uploads_that_were_never_tidied():
    files = {"other/old_tape.wmv": {"youtube_id": "aaaaaaaaaaa", "match": "size"}}
    chosen = {"other/old_tape.wmv": {"decision": "upload"}}
    video = {"id": "aaaaaaaaaaa", "snippet": {"title": "old_tape"}, "status": {"privacyStatus": "unlisted"}}
    assert [r["title"] for r in su.plan(files, chosen, {"aaaaaaaaaaa": video})] == ["Old tape"]
    assert su.plan(files, chosen, {"aaaaaaaaaaa": video}, done={"aaaaaaaaaaa"}) == []
    video["snippet"]["title"] = "Old tape"
    assert su.plan(files, chosen, {"aaaaaaaaaaa": video}) == []


def test_corrections_win_over_the_file():
    files = {"2010/birthday.wmv": {"youtube_id": "aaaaaaaaaaa", "match": "size", "modified": "2010-03-01"}}
    video = {"id": "aaaaaaaaaaa", "snippet": {"title": "birthday"}, "status": {"privacyStatus": "private"}}
    row = su.plan(files, {"2010/birthday.wmv": {"decision": "upload"}}, {"aaaaaaaaaaa": video},
                  corrections={"aaaaaaaaaaa": {"date": "2010-05-04", "title": "The party"}})[0]
    assert (row["recording_date"], row["date_from"], row["title"]) == ("2010-05-04", "given by the family", "The party")
