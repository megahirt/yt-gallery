import rename_local_files as rl


def test_check_skips_missing_files_and_taken_names(tmp_path):
    (tmp_path / "2020").mkdir()
    (tmp_path / "2020" / "a.mp4").write_text("")
    (tmp_path / "2020" / "b.mp4").write_text("")
    (tmp_path / "2020" / "b [bbbbbbbbbbb].mp4").write_text("")
    plan = [
        {"path": "2020/a.mp4", "new_name": "a [aaaaaaaaaaa].mp4"},
        {"path": "2020/b.mp4", "new_name": "b [bbbbbbbbbbb].mp4"},
        {"path": "2020/gone.mp4", "new_name": "gone [ccccccccccc].mp4"},
    ]
    ok, problems = rl.check(tmp_path, plan)
    assert ok == [(tmp_path / "2020" / "a.mp4", tmp_path / "2020" / "a [aaaaaaaaaaa].mp4")]
    assert problems == ["name taken: 2020/b [bbbbbbbbbbb].mp4", "missing: 2020/gone.mp4"]
