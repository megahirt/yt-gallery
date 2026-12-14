"""
Tidies up after videos that were deleted from YouTube.

    uv run fetch_videos.py        # first: the current list of videos
    uv run prune_deleted.py       # shows what would be tidied up
    uv run prune_deleted.py --apply

Nothing is thrown away. Catalog entries of deleted videos (catalog.json,
review.json, file_names.json, file_sizes.json, pending_youtube.json) move to
catalog/deleted.json, and their local download, proposal and frame move into
`deleted/` folders. The download may be the last copy of a video, so it is
kept until you remove it yourself.

As a guard against a broken or partial fetch, it refuses to run when
videos_full.json is more than a day old or when more than MAX_REMOVALS videos
would go, unless --force is given.
"""

import argparse
import json
import sys
import time
from pathlib import Path

from make_simple_video_list import CATALOG_FILE

HERE = Path(__file__).parent
VIDEOS_FULL_FILE = HERE / "videos_full.json"
CATALOG_DIR = CATALOG_FILE.parent
CATALOG_FILES = ["catalog.json", "review.json", "file_names.json", "file_sizes.json",
                 "pending_youtube.json"]
DELETED_FILE = CATALOG_DIR / "deleted.json"
# Local files per video: (folder, file pattern).
LOCAL_FILES = [
    (HERE / "media", "{}.mp4"),
    (HERE / "proposals", "{}.json"),
    (HERE / "proposals" / "frames", "{}.jpg"),
]
MAX_REMOVALS = 20
MAX_AGE_HOURS = 24


def stale_entries(catalogs, existing_ids):
    """{file name: [ids]} of the entries whose video no longer exists."""
    return {
        name: sorted(video_id for video_id in data if video_id not in existing_ids)
        for name, data in catalogs.items()
        if any(video_id not in existing_ids for video_id in data)
    }


def stale_files(existing_ids):
    """Local files that belong to videos that no longer exist."""
    found = []
    for folder, pattern in LOCAL_FILES:
        suffix = pattern.format("")
        for path in sorted(folder.glob(f"*{suffix}")):
            video_id = path.name[: -len(suffix)]
            if len(video_id) == 11 and video_id not in existing_ids:
                found.append(path)
    return found


def archive_entries(catalogs, stale, deleted, when):
    """Move the stale entries out of `catalogs` into `deleted` (in place)."""
    for name, ids in stale.items():
        for video_id in ids:
            record = deleted.setdefault(video_id, {"deleted": when})
            record[name.removesuffix(".json")] = catalogs[name].pop(video_id)
    return catalogs, deleted


def read_json(path):
    return json.loads(path.read_text()) if path.exists() else None


def write_json(path, data):
    path.write_text(json.dumps(data, indent=2, sort_keys=True, ensure_ascii=False) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--apply", action="store_true", help="move things (default: only show them)")
    parser.add_argument("--force", action="store_true", help="skip the safety checks")
    args = parser.parse_args()

    if not VIDEOS_FULL_FILE.exists():
        sys.exit(f"{VIDEOS_FULL_FILE.name} not found. Run `uv run fetch_videos.py` first.")
    age_hours = (time.time() - VIDEOS_FULL_FILE.stat().st_mtime) / 3600
    if age_hours > MAX_AGE_HOURS and not args.force:
        sys.exit(f"{VIDEOS_FULL_FILE.name} is {age_hours:.0f} hours old. Run `uv run fetch_videos.py` first.")
    existing_ids = {video["id"] for video in json.loads(VIDEOS_FULL_FILE.read_text())}
    if not existing_ids:
        sys.exit(f"{VIDEOS_FULL_FILE.name} lists no videos; not touching anything.")

    catalogs = {name: data for name in CATALOG_FILES if (data := read_json(CATALOG_DIR / name)) is not None}
    stale = stale_entries(catalogs, existing_ids)
    files = stale_files(existing_ids)
    gone = set().union(*stale.values(), (p.name.split(".")[0] for p in files))
    if not gone:
        print(f"Nothing to tidy: everything belongs to one of the {len(existing_ids)} videos on YouTube.")
        return

    print(f"{len(gone)} deleted video(s): {', '.join(sorted(gone))}")
    for name, ids in stale.items():
        print(f"  catalog/{name}: {len(ids)} entr{'y' if len(ids) == 1 else 'ies'} → catalog/{DELETED_FILE.name}")
    for path in files:
        print(f"  {path.relative_to(HERE)} → {path.parent.relative_to(HERE)}/deleted/")
    if len(gone) > MAX_REMOVALS and not args.force:
        sys.exit(f"More than {MAX_REMOVALS} videos; this looks like a partial fetch. Use --force if it is right.")
    if not args.apply:
        print("Nothing changed. Run again with --apply to do this.")
        return

    when = time.strftime("%Y-%m-%d")
    catalogs, deleted = archive_entries(catalogs, stale, read_json(DELETED_FILE) or {}, when)
    if stale:
        write_json(DELETED_FILE, deleted)
        for name in stale:
            write_json(CATALOG_DIR / name, catalogs[name])
    for path in files:
        target = path.parent / "deleted" / path.name
        target.parent.mkdir(exist_ok=True)
        path.rename(target)
    print("Done." + (" Commit catalog/ to the private repo." if stale else ""))


if __name__ == "__main__":
    main()
