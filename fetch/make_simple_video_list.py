"""
Reads videos_full.json and playlists_full.json and writes one simplified video
list per site (videos.json for the default site, videos_<site>.json for the
rest) plus sites.json, the list of sites the gallery's site switcher shows.
See MAPPINGS.md for the full field mapping reference.
"""

import csv
import json
import os
import re
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).parent
VIDEOS_FULL_FILE = HERE / "videos_full.json"
PLAYLISTS_FULL_FILE = HERE / "playlists_full.json"
OUTPUT_FILE = HERE / "videos.json"
PRIVATE_FILE = HERE / "videos_private.json"

# The catalog holds the metadata YouTube has no field for, keyed by video ID.
# It lives in the private yt-gallery-catalog repo, checked out at fetch/catalog.
# It is optional locally; the deploy sets REQUIRE_CATALOG=1 so that a missing
# catalog fails the run instead of publishing a site without it.
CATALOG_FILE = HERE / "catalog" / "catalog.json"
# Only these catalog fields are copied into the published video lists.
# Anything else in the catalog stays private.
CATALOG_FIELDS = ("site", "people", "places", "summary", "date_precision")
# Collections the family browses by (trips, series, people growing up, ...),
# kept in the catalog because YouTube playlists can't hold this many cheaply.
# A list of {"id", "title", "description", "kind", "videos": [ids in order],
# "replaces": [playlist titles it supersedes]}. Each one is published on the
# videos it holds, alongside their YouTube playlists.
COLLECTIONS_FILE = HERE / "catalog" / "collections.json"
# The extra sites each collection is on: {collection id: [site ids]}, written by
# decide_sites.py. Every collection is also on the home site of its videos.
SITE_COLLECTIONS_FILE = HERE / "catalog" / "site_collections.json"
# New titles, descriptions and dates waiting to be sent to YouTube by
# apply_metadata.py. The gallery shows them right away; once sent, YouTube's
# own values (the same ones) are used. Dates set year-only when uploading are
# listed in upload_dates.csv.
UPLOAD_DATES_FILE = HERE / "catalog" / "upload_dates.csv"

SITES_FILE = HERE / "sites.json"
# Paths to use instead of the ones in SITES: {site id: "/path"}. The base site has
# every family video and is protected only by an address nobody can guess, so its
# real path must never appear in this public repo or in the public deploy logs.
SITE_PATHS_FILE = HERE / "catalog" / "site_paths.json"

# Every video has one home site (its `site`) and is always on it: work videos
# on the work site, all the rest on the base site. The root of the domain only
# shows a picture (gallery/scripts/root-pages.mjs).
# The sites marked `picks` are picks of collections from there (see
# SITE_COLLECTIONS_FILE). Each site gets its own output file, so a site's
# published videos.json only lists its own videos.
# The base site has a switcher to see the videos of any other site in place;
# the others are self-contained under their path. `label` is the name in that
# switcher, `title` the name shown at the top of the site itself.
SITES = [
    {"id": "family", "label": "All Family", "title": "MegaHirt Gallery", "path": "/family"},
    {"id": "hirt", "label": "Nana and Papa", "title": "Nana and Papa's Videos", "path": "/hirt", "picks": True},
    {"id": "barton", "label": "Barton Family", "title": "Barton Family Videos", "path": "/barton", "picks": True},
    {"id": "cousins", "label": "Cousins", "title": "Cousins Videos", "path": "/cousins", "picks": True},
    {"id": "work", "label": "Work", "title": "MegaHirt Work Videos", "path": "/work"},
    {"id": "other", "label": "Other", "title": "MegaHirt Other Videos", "path": "/other"},
]
DEFAULT_SITE = SITES[0]["id"]
PICK_SITES = [site["id"] for site in SITES if site.get("picks")]
# A video carrying any of these tags has that site as its home instead of the
# default one, unless the catalog says otherwise. Tags are compared
# case-insensitively.
SITE_TAGS = {
    "work": ["work"],
}


def site_paths():
    """{site id: path}, with the private paths from the catalog."""
    paths = {site["id"]: site["path"] for site in SITES}
    private = json.loads(SITE_PATHS_FILE.read_text()) if SITE_PATHS_FILE.exists() else {}
    if os.environ.get("REQUIRE_CATALOG") and DEFAULT_SITE not in private:
        raise ValueError(f"{SITE_PATHS_FILE.name} in the catalog has no path for the {DEFAULT_SITE} site")
    paths.update(private)
    # Messages leave the paths out: they end up in the public deploy logs.
    if set(private) - {site["id"] for site in SITES}:
        raise ValueError(f"{SITE_PATHS_FILE.name} names an unknown site")
    if len(set(paths.values())) < len(paths):
        raise ValueError(f"{SITE_PATHS_FILE.name}: two sites have the same path")
    for site, path in paths.items():
        if not re.fullmatch(r"/[a-z0-9][a-z0-9-]+", path):
            raise ValueError(f"{SITE_PATHS_FILE.name}: the path of {site} must be like /some-name")
    return paths


def site_for(tags):
    """Return the home site of a video with these tags."""
    lowered = {tag.lower() for tag in tags}
    for site, site_tags in SITE_TAGS.items():
        if lowered & {tag.lower() for tag in site_tags}:
            return site
    return DEFAULT_SITE


def site_output_file(site):
    """videos.json for the default site, videos_<site>.json for the others."""
    if site == DEFAULT_SITE:
        return OUTPUT_FILE
    return OUTPUT_FILE.with_name(f"{OUTPUT_FILE.stem}_{site}{OUTPUT_FILE.suffix}")


def build_membership_lookup(playlists_full):
    """Return {video_id: [{"id": playlist_id, "title": playlist_title}, ...]}."""
    lookup = defaultdict(list)
    for m in playlists_full["memberships"]:
        lookup[m["video_id"]].append({
            "id": m["playlist_id"],
            "title": m["playlist_title"],
        })
    return lookup


_DURATION_RE = re.compile(r"^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$")


def format_duration(iso_duration):
    """Turn a YouTube ISO 8601 duration ("PT1H2M3S") into "1:02:03" / "2:03".

    Returns None when the duration is missing or not in the expected form.
    """
    if not iso_duration:
        return None
    match = _DURATION_RE.match(iso_duration)
    if not match:
        return None
    days, hours, minutes, seconds = (int(part or 0) for part in match.groups())
    hours += days * 24
    if hours:
        return f"{hours}:{minutes:02d}:{seconds:02d}"
    return f"{minutes}:{seconds:02d}"


def load_catalog():
    """Return {video_id: {field: value}} from the catalog, or {} if absent."""
    if not CATALOG_FILE.exists():
        if os.environ.get("REQUIRE_CATALOG"):
            raise FileNotFoundError(f"Catalog not found: {CATALOG_FILE}")
        return {}
    return json.loads(CATALOG_FILE.read_text())


def load_collections():
    """The catalog's collections, or [] if there are none."""
    if not COLLECTIONS_FILE.exists():
        return []
    return json.loads(COLLECTIONS_FILE.read_text())


def load_site_collections():
    """{collection id: [site ids]} from the catalog, or {} if there is none."""
    if not SITE_COLLECTIONS_FILE.exists():
        return {}
    return json.loads(SITE_COLLECTIONS_FILE.read_text())


def sites_for_videos(videos, collections, placement):
    """{video id: set of site ids it shows on}: its home site, plus every site
    one of its collections was placed on."""
    result = {video["id"]: {video["site"]} for video in videos}
    for collection in collections:
        for video_id in collection["videos"]:
            if video_id in result:
                result[video_id].update(placement.get(collection["id"], []))
    return result


def video_for_site(video, site, placement):
    """The video as published on one site. Its home site lists all its
    collections; the others only those placed there."""
    if site == video["site"]:
        return video
    return {**video, "playlists": [
        ref for ref in video["playlists"]
        if ref["id"].startswith("c-") and site in placement.get(ref["id"].removeprefix("c-"), [])]}


def apply_collections(videos, collections):
    """Add each collection to the playlists of the videos it holds.

    A video's ref carries the collection's kind, description and its position
    in the collection, so the gallery can group, describe and order them.
    YouTube playlists a collection replaces are dropped from its videos.
    """
    by_id = {video["id"]: video for video in videos}
    for collection in collections:
        for position, video_id in enumerate(collection["videos"]):
            video = by_id.get(video_id)
            if video is None:
                continue
            replaced = set(collection.get("replaces", []))
            video["playlists"] = [p for p in video["playlists"] if p["title"] not in replaced]
            video["playlists"].append({
                "id": f"c-{collection['id']}",
                "title": collection["title"],
                "kind": collection.get("kind", "other"),
                "description": collection.get("description", ""),
                "position": position,
                # Old titles, so links made before it was renamed still work.
                **({"formerly": collection["formerly"]} if collection.get("formerly") else {}),
            })
    return videos


def apply_catalog(video, catalog):
    """Copy the published catalog fields for this video onto it.

    A `site` in the catalog overrides the one derived from the tags.
    """
    entry = catalog.get(video["id"], {})
    for field in CATALOG_FIELDS:
        if entry.get(field):
            video[field] = entry[field]
    return video


def load_metadata():
    """(metadata, applied, family_dates, year_only_ids) from the catalog; empty if absent."""
    from apply_metadata import APPLIED_FILE, CORRECTIONS_FILE, METADATA_FILE, read_json

    year_only = set()
    if UPLOAD_DATES_FILE.exists():
        with UPLOAD_DATES_FILE.open(newline="") as f:
            year_only = {row["youtube_id"] for row in csv.DictReader(f)
                         if "year only" in row.get("date_from", "")}
    # Only a correction with a date settles the date: some just give a title.
    family_dates = {i for i, c in read_json(CORRECTIONS_FILE, {}).items() if c.get("date")}
    return read_json(METADATA_FILE, {}), read_json(APPLIED_FILE, {}), family_dates, year_only


def apply_metadata(video, metadata, applied, family_dates, year_only):
    """Show the catalog's new title, description and date before YouTube has them.

    Also sets date_precision, so a date known only to the month or year is
    shown as "July 2009" or "2009" rather than as the first of the month.
    """
    from apply_metadata import full_date, precision, wanted

    video_id = video["id"]
    entry = metadata.get(video_id)
    if entry is not None:
        title, description, date = wanted(entry, family_dates, video_id)
        sent = applied.get(video_id, {})
        if (title, description, date) != (sent.get("title"), sent.get("description"), sent.get("date")):
            if title:
                video["title"] = title
            if description is not None:
                video["description"] = description
            if date:
                video["videoDate"] = full_date(date)
        if date:
            video["date_precision"] = precision(date)
            # A closer guess, only to put the video in the right place in a
            # list: "2009" can still sort as summer 2009.
            if (entry.get("date_about") or "").startswith(date + "-"):
                video["videoDate"] = full_date(entry["date_about"])
            return video
    if video_id in year_only and (video.get("videoDate") or "")[5:10] == "01-01":
        video["date_precision"] = "year"
    return video


def simplify_video(item, membership_lookup):
    video_id = item["id"]
    snippet = item["snippet"]
    status = item["status"]
    statistics = item.get("statistics", {})
    thumbnails = snippet.get("thumbnails", {})
    recording = item.get("recordingDetails", {})

    high_thumb = thumbnails.get("high")
    standard_thumb = thumbnails.get("standard") or high_thumb

    return {
        "id": video_id,
        "url": f"https://www.youtube.com/watch?v={video_id}",
        "title": snippet["title"],
        "description": snippet.get("description", ""),
        "uploadDate": snippet["publishedAt"],
        "videoDate": recording.get("recordingDate"),
        "duration": format_duration(item.get("contentDetails", {}).get("duration")),
        "tags": snippet.get("tags", []),
        "site": site_for(snippet.get("tags", [])),
        "privacyStatus": status["privacyStatus"],
        "thumbnails": {
            "high": high_thumb,
            "standard": standard_thumb,
            # Widescreen; only there when the picture is big enough.
            **({"maxres": thumbnails["maxres"]} if thumbnails.get("maxres") else {}),
        },
        "channelId": snippet["channelId"],
        "categoryId": snippet.get("categoryId"),
        "viewCount": statistics.get("viewCount", "0"),
        "playlists": membership_lookup.get(video_id, []),
    }


def main():
    if not VIDEOS_FULL_FILE.exists():
        raise FileNotFoundError(
            f"Input file not found: {VIDEOS_FULL_FILE}\n"
            "Run `uv run fetch_videos.py` first."
        )
    if not PLAYLISTS_FULL_FILE.exists():
        raise FileNotFoundError(
            f"Input file not found: {PLAYLISTS_FULL_FILE}\n"
            "Run `uv run fetch_videos.py` first."
        )

    videos_full = json.loads(VIDEOS_FULL_FILE.read_text())
    playlists_full = json.loads(PLAYLISTS_FULL_FILE.read_text())

    membership_lookup = build_membership_lookup(playlists_full)
    catalog = load_catalog()
    metadata = load_metadata()
    simplified = [
        apply_metadata(apply_catalog(simplify_video(item, membership_lookup), catalog), *metadata)
        for item in videos_full
    ]
    collections = load_collections()
    placement = load_site_collections()
    apply_collections(simplified, collections)

    public = [v for v in simplified if v["privacyStatus"] != "private"]
    private = [v for v in simplified if v["privacyStatus"] == "private"]

    unknown = sorted({v["site"] for v in public} - {site["id"] for site in SITES}
                     | {site for sites in placement.values() for site in sites} - set(PICK_SITES))
    if unknown:
        raise ValueError(f"Catalog uses unknown site(s): {', '.join(unknown)}")

    video_sites = sites_for_videos(public, collections, placement)
    paths = site_paths()
    site_list = []
    for site in SITES:
        site_videos = [video_for_site(v, site["id"], placement) for v in public if site["id"] in video_sites[v["id"]]]
        output_file = site_output_file(site["id"])
        output_file.write_text(json.dumps(site_videos, indent=2))
        print(f"Wrote {len(site_videos)} {site['id']} videos → {output_file}")
        site_list.append({**{k: v for k, v in site.items() if k != "picks"}, "path": paths[site["id"]],
                          "count": len(site_videos), "file": output_file.name})

    SITES_FILE.write_text(json.dumps(site_list, indent=2))
    print(f"Wrote {len(site_list)} sites → {SITES_FILE}")

    PRIVATE_FILE.write_text(json.dumps(private, indent=2))
    print(f"Wrote {len(private)} private videos → {PRIVATE_FILE}")


if __name__ == "__main__":
    main()
