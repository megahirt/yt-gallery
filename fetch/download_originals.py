"""
Downloads the best-quality copy of every family video that is on YouTube but
not in the family folders, sorted into year folders.

    uv run match_local_files.py      # first: works out what is missing
    uv run download_originals.py     # → <family folder>/<year>/downloaded/
    uv run download_originals.py ID  # just these
    uv run download_originals.py --to-originals   # → originals/<year>/ instead

Files are named like the rest of the family folders:
"YYYY-MM-DD Title [ID].ext". They go into a `downloaded` subfolder of each
year folder, to be looked at before they are moved up. The date (and so the
year) is the recording date as best it can be guessed (see review.py), since
the upload is often later. Copies already in originals/ are moved, not
downloaded again. Private videos are skipped: they would
need a signed-in browser. Safe to re-run: finished downloads are skipped.
"""

import argparse
import json
import re
import shutil
import os
import shlex
import subprocess
import sys
from pathlib import Path

import review
from plan_local_names import clean_title
from make_simple_video_list import CATALOG_FILE
from match_local_files import LOCAL_FILES_FILE, site_of

HERE = Path(__file__).parent
VIDEOS_FULL_FILE = HERE / "videos_full.json"
ORIGINALS_DIR = HERE / "originals"
SITE = "family"


def date_for(video, file_name=""):
    """The recording date to name and file a video under (YYYY-MM-DD)."""
    snippet = video["snippet"]
    date, _ = review.guess_date(
        [("title", snippet["title"]), ("file name", file_name), ("description", snippet.get("description", ""))],
        snippet["publishedAt"],
    )
    return date or snippet["publishedAt"][:10]


def year_for(video, file_name=""):
    return date_for(video, file_name)[:4]


def file_stem(video, date):
    return f"{date} {clean_title(video['snippet']['title'], date)} [{video['id']}]"


def wanted(videos_full, local_files, catalog):
    """The videos of SITE that no file in the folders matches, oldest first."""
    have = {info["youtube_id"] for info in local_files.get("files", {}).values() if info.get("youtube_id")}
    return sorted(
        (v for v in videos_full
         if v["id"] not in have and site_of(v, catalog) == SITE and v["status"]["privacyStatus"] != "private"),
        key=lambda v: v["snippet"]["publishedAt"],
    )


def finished(folder, video_id):
    """A finished download of this video in folder, if there is one."""
    for path in folder.glob(f"*[[]{video_id}[]].*"):
        if path.suffix not in {".part", ".ytdl"} and not re.search(r"\.f\d+$", path.stem):
            return path
    return None


def already_downloaded(video_id):
    return any(finished(folder, video_id) for folder in ORIGINALS_DIR.glob("*"))


def yt_dlp_command(video_id, folder, stem):
    return [
        "yt-dlp",
        # Best video and best audio, merged; mkv holds any combination.
        "--format", "bv*+ba/b",
        "--merge-output-format", "mkv",
        "--output", str(folder / f"{stem.replace('%', '%%')}.%(ext)s"),
        "--no-playlist",
        "--no-progress",
        "--sleep-interval", "3",
        "--max-sleep-interval", "8",
        "--retries", "5",
        *shlex.split(os.environ.get("YT_DLP_EXTRA_ARGS", "")),
        f"https://www.youtube.com/watch?v={video_id}",
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("ids", nargs="*", help="just these videos")
    parser.add_argument("--to-originals", action="store_true", help=f"download into {ORIGINALS_DIR} instead")
    args = parser.parse_args()

    videos_full = json.loads(VIDEOS_FULL_FILE.read_text())
    by_id = {v["id"]: v for v in videos_full}
    names = review.read_json(CATALOG_FILE.parent / "file_names.json", {})
    local_files = review.read_json(LOCAL_FILES_FILE, {})
    if args.ids:
        todo = [by_id[video_id] for video_id in args.ids]
    else:
        if not local_files:
            raise SystemExit("Run `uv run match_local_files.py --root <folder>` first.")
        todo = wanted(videos_full, local_files, review.read_json(CATALOG_FILE, {}))
    base = ORIGINALS_DIR if args.to_originals else Path(local_files["root"])

    plan = []
    for video in todo:
        date = date_for(video, names.get(video["id"], ""))
        folder = base / date[:4] if args.to_originals else base / date[:4] / "downloaded"
        if not finished(folder, video["id"]):
            plan.append((video, date, folder))
    print(f"{len(plan)} videos to download into {base}", flush=True)
    failed = []
    for number, (video, date, folder) in enumerate(plan, 1):
        stem = file_stem(video, date)
        folder.mkdir(parents=True, exist_ok=True)
        print(f"[{number}/{len(plan)}] {folder.relative_to(base)}/{stem}", flush=True)
        earlier = next((p for d in ORIGINALS_DIR.glob("*") if (p := finished(d, video["id"]))), None)
        if earlier and not args.to_originals:
            shutil.move(earlier, folder / f"{stem}{earlier.suffix}")
            print(f"    moved from {earlier}", flush=True)
            continue
        # A second try: YouTube sometimes hands out an empty stream.
        if not any(subprocess.run(yt_dlp_command(video["id"], folder, stem), check=False).returncode == 0
                   for _ in range(2)):
            failed.append(video["id"])
    print(f"Done: {len(plan) - len(failed)} downloaded, {len(failed)} failed", flush=True)
    for video_id in failed:
        print(f"  failed: {video_id}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
