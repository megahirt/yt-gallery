import decide_uploads as du


def test_name_key_ignores_case_punctuation_and_copy_numbers():
    assert du.name_key("2009/Swinging_Under the tree.wmv") == "swinging under the tree"
    assert du.name_key("x/birthday video outtakes (1).mpg") == "birthday video outtakes"


def test_copies_suggest_keeping_the_biggest():
    files = {
        "2009/first steps.wmv": {"size": 100},
        "2009 DVD/Tricks/first steps.wmv": {"size": 120},
        "2009/other.wmv": {"size": 5},
    }
    lengths = {"2009/first steps.wmv": 30.2, "2009 DVD/Tricks/first steps.wmv": 30.6}
    assert du.suggestions(list(files), files, lengths) == {
        "2009/first steps.wmv": ("skip", "copy of 2009 DVD/Tricks/first steps.wmv")}


def test_same_name_different_length_is_not_a_copy():
    files = {"a/tandem biking 1.3g2": {"size": 10}, "a/tandem biking 2.3g2": {"size": 20}}
    lengths = {"a/tandem biking 1.3g2": 30, "a/tandem biking 2.3g2": 90}
    assert du.suggestions(list(files), files, lengths) == {}


def test_same_size_is_a_copy_whatever_the_name():
    files = {"2009/a.wmv": {"size": 77}, "2009 DVD/b/c.wmv": {"size": 77}}
    assert du.suggestions(list(files), files, {}) == {"2009/a.wmv": ("skip", "copy of 2009 DVD/b/c.wmv")}


def test_intros_and_outtakes():
    files = {"other/intros/logo.wmv": {"size": 1}, "x/party outtakes.mp4": {"size": 2},
             "x/show intro.mp4": {"size": 3}, "x/5 reasons with intro.mp4": {"size": 4}}
    found = du.suggestions(list(files), files, {})
    assert set(found) == {"other/intros/logo.wmv", "x/party outtakes.mp4", "x/show intro.mp4"}


def test_uncut_next_to_highlights_waits():
    files = {"d/may highlights.wmv": {"size": 1}, "d/may uncut.wmv": {"size": 2}, "d/june uncut.wmv": {"size": 3}}
    assert du.suggestions(list(files), files, {}) == {
        "d/may uncut.wmv": ("later", "uncut version of may highlights.wmv")}


def test_plausible_length():
    assert du.plausible_length(120, 50e6) == 120
    assert du.plausible_length(2, 1.2e9) is None
    assert du.plausible_length(None, 10) is None


def test_group_of():
    assert du.group_of("2009 DVD/Tricks/page 1/x.wmv") == "2009 DVD/Tricks"
    assert du.group_of("2010/x.wmv") == "2010"
    assert du.group_of("x.wmv") == "(top)"


def test_clean_decisions_keeps_known_paths_and_choices():
    assert du.clean_decisions({"a": "upload", "b": "delete", "c": "skip", "a2": ""}, {"a", "b", "a2"}) == \
        {"a": "upload", "a2": ""}


def test_to_upload_and_batches():
    import prepare_uploads as pu
    files = {"2009/a.wmv": {}, "2009/b.wmv": {"youtube_id": "aaaaaaaaaaa"}, "2010/c.mp4": {}, "2010/d.mp4": {}}
    decisions = {"2010/c.mp4": {"decision": "upload"}, "2009/a.wmv": {"decision": "upload"},
                 "2009/b.wmv": {"decision": "upload"}, "2010/d.mp4": {"decision": "later"}, "gone.mp4": {"decision": "upload"}}
    assert pu.to_upload(files, decisions) == ["2009/a.wmv", "2010/c.mp4"]
    assert pu.batches(list(range(32))) == [list(range(15)), list(range(15, 30)), [30, 31]]


def test_link_name_avoids_clashes():
    import prepare_uploads as pu
    assert pu.link_name("a.wmv", set()) == "a.wmv"
    assert pu.link_name("a.wmv", {"a.wmv", "a (2).wmv"}) == "a (3).wmv"


def test_follow_renames():
    decisions = {"2008/a.wmv": {"decision": "upload"}, "2008/b.wmv": {"decision": "skip"}}
    renames = [("2008/a.wmv", "2008/a [aaaaaaaaaaa].wmv"), ("2010/x.wmv", "2010/y.wmv")]
    assert du.follow_renames(decisions, renames) == {
        "2008/a [aaaaaaaaaaa].wmv": {"decision": "upload"}, "2008/b.wmv": {"decision": "skip"}}
