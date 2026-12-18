import cut_sections as cs


def test_clean_cuts_sorts_merges_and_clamps():
    assert cs.clean_cuts([[50, 60], [-5, 10], [55, 70], [80, 80], [90, 200]], 100) == [
        (0.0, 10.0), (50.0, 70.0), (90.0, 100.0)]


def test_keep_spans_is_the_rest():
    assert cs.keep_spans([[10, 20], [50, 60]], 100) == [(0.0, 10.0), (20.0, 50.0), (60.0, 100.0)]
    assert cs.keep_spans([[0, 20], [90, 100]], 100) == [(20.0, 90.0)]
    assert cs.keep_spans([], 30) == [(0.0, 30.0)]


def test_filter_graph_joins_every_kept_span():
    graph = cs.filter_graph([(0, 10), (20, 30.5)])
    assert "[0:v]trim=start=20.000:end=30.500,setpts=PTS-STARTPTS[v1]" in graph
    assert "[0:a]atrim=start=0.000:end=10.000,asetpts=PTS-STARTPTS[a0]" in graph
    assert graph.endswith("[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]")


def test_output_name_drops_the_youtube_id():
    assert cs.output_name("2009/clips [RFVB7g4V0MU].wmv") == "clips.mp4"
    assert cs.output_name("2009/may highlights.wmv") == "may highlights.mp4"


def test_scene_times():
    log = "[Parsed_showinfo_1] n:0 pts:900 pts_time:30.0333 ...\n n:1 pts_time:61.5 x"
    assert cs.scene_times(log) == [30.03, 61.5]
