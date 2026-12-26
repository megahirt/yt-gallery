import pytest

import decide_sites as ds

VIDEOS = [
    {"id": "a", "title": "A", "site": "family"},
    {"id": "b", "title": "B", "site": "work"},
    {"id": "c", "title": "C", "site": "family"},
]
COLLECTIONS = [{"id": "nana", "title": "Nana", "videos": ["a", "gone"]},
               {"id": "church", "title": "Church", "videos": ["a", "b"]},
               {"id": "empty", "title": "Empty", "videos": ["gone"]}]


def test_the_base_shows_every_collection_with_family_videos():
    data = ds.state(VIDEOS, COLLECTIONS + [{"id": "code", "title": "Code", "videos": ["b"]}], {})
    cards = {c["id"]: c for c in data["collections"]}
    assert set(cards) == {"church", "nana"}  # "empty" has no videos, "code" is all work
    assert cards["church"]["sites"] == [] and cards["church"]["count"] == 2
    assert [s["id"] for s in data["sites"]] == ["family", "hirt", "barton", "cousins"]


def test_counts_follow_the_placement():
    placement = {"church": ["hirt", "cousins"], "nana": ["hirt"]}
    sites = {s["id"]: s["videos"] for s in ds.state(VIDEOS, COLLECTIONS, placement)["sites"]}
    assert sites == {"family": 2, "hirt": 2, "barton": 0, "cousins": 2}


def test_place_sets_exactly_these_sites_in_order():
    placement = ds.place({"nana": ["hirt"]}, "church", ["cousins", "hirt"], COLLECTIONS)
    assert placement == {"nana": ["hirt"], "church": ["hirt", "cousins"]}
    assert ds.place({"nana": ["hirt"]}, "nana", [], COLLECTIONS) == {}


@pytest.mark.parametrize("collection,sites", [("nope", ["hirt"]), ("nana", ["nope"]), ("nana", ["family"]), ("nana", "hirt"), ("nana", None)])
def test_place_rejects_unknown_names(collection, sites):
    with pytest.raises(ValueError):
        ds.place({}, collection, sites, COLLECTIONS)
