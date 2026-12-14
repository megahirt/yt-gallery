"""
Finds the gaps between the family folders and YouTube by video length and
title, without downloading anything from YouTube.

    uv run match_local_files.py     # first: what is matched by ID, size or name
    uv run find_gaps.py             # report from the lengths known so far
    uv run find_gaps.py --probe     # also read the length of every unmatched
                                    # file (OneDrive fetches each one, and it
                                    # is put back to cloud-only afterwards)

Two sides are compared:
  YouTube  family videos with no original in the folders (none at all, or
           only a copy in a `downloaded` folder)
  folders  files with no YouTube ID that are not in a `downloaded` folder

A file and a video of the same length (to the second) whose titles also
agree are probably the same video; the length alone is not enough, since many
short clips share a length by chance. A similar title with a different length
is listed too: often an edit of the same footage, or a length OneDrive got
wrong.

Lengths of local files are kept in catalog/local_durations.json, keyed by path
(with the size, so a changed file is read again). Writes
catalog/gap_report.md and catalog/gap_pairs.csv.
"""

import argparse
import collections
import csv
import datetime
import difflib
import json
import re
import shutil
import subprocess
from pathlib import Path

from make_simple_video_list import CATALOG_FILE
from match_local_files import (LOCAL_FILES_FILE, VIDEOS_FULL_FILE, normalise, path_score, read_json,
                               site_of, stem)

HERE = Path(__file__).parent
DURATIONS_FILE = CATALOG_FILE.parent / "local_durations.json"
REPORT_FILE = CATALOG_FILE.parent / "gap_report.md"
PAIRS_FILE = CATALOG_FILE.parent / "gap_pairs.csv"
EVICT_SCRIPT = HERE / "evict.swift"
SITE = "family"
# Lengths within this many seconds count as the same (YouTube rounds down).
SAME_LENGTH = 1
SIMILAR_TITLE = 0.6
# Many short clips share a length by chance, so a same-length pair also needs
# titles that agree this much.
SAME_LENGTH_TITLE = 0.55
# Stop reading files when the disk gets this full.
MIN_FREE_BYTES = 8e9
EVICT_BATCH = 20
ISO_DURATION = re.compile(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?")


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------

def iso_seconds(text):
    """Seconds in a YouTube duration like "PT1H2M3S"."""
    found = ISO_DURATION.fullmatch(text or "")
    if not found:
        return None
    days, hours, minutes, seconds = (int(part or 0) for part in found.groups())
    return ((days * 24 + hours) * 60 + minutes) * 60 + seconds


def in_downloaded(path):
    return "downloaded" in path.split("/")[:-1]


def title_score(title, path):
    """How alike a video title and a file (with its folders) are, 0 to 1."""
    title = normalise(title)
    name = normalise(stem(path.rsplit("/", 1)[-1]))
    return round(max(difflib.SequenceMatcher(None, title, name).ratio(), path_score(title, path)), 2)


def sides(files, videos_full, catalog):
    """(videos with no original in the folders, files with no video)."""
    present = {info["youtube_id"] for path, info in files.items()
               if info.get("youtube_id") and not in_downloaded(path)}
    videos = [v for v in videos_full
              if v["id"] not in present and site_of(v, catalog) == SITE and v["status"]["privacyStatus"] != "private"]
    loose = [path for path, info in files.items() if not info.get("youtube_id") and not in_downloaded(path)]
    return videos, loose


def pair_up(videos, loose, lengths):
    """Candidate pairs, best first: (kind, title score, video, path, video seconds, file seconds).

    kind is "same length" or "similar title" (different or unknown length).
    """
    pairs = []
    for video in videos:
        video_seconds = iso_seconds(video["contentDetails"].get("duration"))
        for path in loose:
            file_seconds = lengths.get(path)
            score = title_score(video["snippet"]["title"], path)
            if video_seconds is not None and file_seconds is not None \
                    and abs(int(file_seconds) - video_seconds) <= SAME_LENGTH and video_seconds > 0 \
                    and score >= SAME_LENGTH_TITLE:
                pairs.append(("same length", score, video, path, video_seconds, file_seconds))
            elif score >= SIMILAR_TITLE:
                pairs.append(("similar title", score, video, path, video_seconds, file_seconds))
    return sorted(pairs, key=lambda p: (p[0] != "same length", -p[1], p[3]))


def clock(seconds):
    if seconds is None:
        return "?"
    seconds = int(seconds)
    hours, rest = divmod(seconds, 3600)
    return f"{hours}:{rest // 60:02d}:{rest % 60:02d}" if hours else f"{rest // 60}:{rest % 60:02d}"


# ---------------------------------------------------------------------------
# Reading lengths
# ---------------------------------------------------------------------------

def known_lengths(files, cache):
    """{path: seconds} for files whose cached length is for their current size."""
    return {path: entry["seconds"] for path, entry in cache.items()
            if path in files and entry.get("size") == files[path]["size"]}


def probe(path):
    result = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                            capture_output=True, text=True, check=False)
    try:
        return round(float(result.stdout.strip()), 2)
    except ValueError:
        return None


def evict(paths):
    """Put files back to cloud-only (OneDrive keeps them online)."""
    if paths:
        subprocess.run(["swift", str(EVICT_SCRIPT), *map(str, paths)], capture_output=True, check=False)


def probe_all(root, files, todo, cache):
    """Reads the length of every path in todo, saving the cache as it goes."""
    fetched = []
    for number, path in enumerate(todo, 1):
        full = root / path
        if shutil.disk_usage(root).free < MIN_FREE_BYTES:
            evict(fetched)
            fetched = []
            if shutil.disk_usage(root).free < MIN_FREE_BYTES:
                print("Stopping: the disk is nearly full. Free some space and run again.")
                break
        was_cloud_only = full.stat().st_blocks == 0
        seconds = probe(full)
        print(f"[{number}/{len(todo)}] {clock(seconds):>8}  {path}", flush=True)
        if seconds is not None:
            cache[path] = {"size": files[path]["size"], "seconds": seconds, "from": "file"}
            DURATIONS_FILE.write_text(json.dumps(cache, indent=1, sort_keys=True, ensure_ascii=False) + "\n")
        if was_cloud_only:
            fetched.append(full)
        if len(fetched) >= EVICT_BATCH:
            evict(fetched)
            fetched = []
    evict(fetched)


# ---------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------

def write_report(videos, loose, lengths, pairs):
    paired_videos = {p[2]["id"] for p in pairs}
    paired_paths = {p[3] for p in pairs}
    same = [p for p in pairs if p[0] == "same length"]
    similar = [p for p in pairs if p[0] == "similar title"]
    youtube_only = [v for v in videos if v["id"] not in paired_videos]
    folder_only = [path for path in loose if path not in paired_paths]
    unknown = [path for path in loose if path not in lengths]

    def row(kind, score, video, path, video_seconds, file_seconds):
        return (f"| {score} | {video['snippet']['title']} ({video['id']}) | {clock(video_seconds)} "
                f"| `{path}` | {clock(file_seconds)} |")

    header = ["| Title score | YouTube | Length | File | Length |", "|---|---|---|---|---|"]
    lines = [
        "# Gaps between the family folders and YouTube",
        "",
        f"{datetime.date.today()} · by length (to the second) and title",
        "",
        "| | Count |",
        "|---|---|",
        f"| YouTube videos with no original in the folders | {len(videos)} |",
        f"| Files in the folders with no YouTube video | {len(loose)} |",
        f"| … whose length is not known yet | {len(unknown)} |",
        f"| Same length: probably the same video | {len(same)} |",
        f"| Similar title, other length: maybe an edit | {len(similar)} |",
        f"| YouTube only: no file of that length or title | {len(youtube_only)} |",
        f"| Folders only: no video of that length or title | {len(folder_only)} |",
        "",
        "## Same length: probably the same video",
        "",
        "Several rows for one video mean several files of that length.",
        "",
        *header,
        *[row(*p) for p in same],
        "",
        "## Similar title, other length: maybe an edit",
        "",
        *header,
        *[row(*p) for p in similar],
        "",
        "## YouTube only",
        "",
        "Only a copy in a `downloaded` folder, if that.",
        "",
        "| Uploaded | Title | ID | Length |",
        "|---|---|---|---|",
    ]
    lines += [f"| {v['snippet']['publishedAt'][:10]} | {v['snippet']['title']} | {v['id']} "
              f"| {clock(iso_seconds(v['contentDetails'].get('duration')))} |"
              for v in sorted(youtube_only, key=lambda v: v["snippet"]["publishedAt"])]
    per_folder = collections.Counter(path.split("/")[0] for path in folder_only)
    lines += ["", "## Folders only", "", "To upload, unless they are not wanted on YouTube.", "",
              "| Folder | Files |", "|---|---|"]
    lines += [f"| {folder} | {count} |" for folder, count in sorted(per_folder.items())]
    if unknown:
        lines += ["", "## Length not known yet", "",
                  "Compared by title only. Run with `--probe` (or fill local_durations.json) to compare lengths.", ""]
        lines += [f"- `{path}`" for path in sorted(unknown)]
    REPORT_FILE.write_text("\n".join(lines) + "\n")

    with PAIRS_FILE.open("w", newline="") as out:
        writer = csv.writer(out)
        writer.writerow(["kind", "title_score", "youtube_id", "title", "youtube_seconds", "path", "file_seconds"])
        for kind, score, video, path, video_seconds, file_seconds in pairs:
            writer.writerow([kind, score, video["id"], video["snippet"]["title"], video_seconds, path, file_seconds])
    return len(same), len(similar), len(youtube_only), len(folder_only), len(unknown)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--probe", action="store_true", help="read the length of every unmatched file")
    args = parser.parse_args()
    local = read_json(LOCAL_FILES_FILE, {})
    if not local:
        raise SystemExit("Run `uv run match_local_files.py --root <folder>` first.")
    root, files = Path(local["root"]), local["files"]
    videos_full = json.loads(VIDEOS_FULL_FILE.read_text())
    videos, loose = sides(files, videos_full, read_json(CATALOG_FILE, {}))

    cache = read_json(DURATIONS_FILE, {})
    if args.probe:
        known = known_lengths(files, cache)
        todo = sorted((path for path in loose if path not in known), key=lambda p: files[p]["size"])
        print(f"Reading the length of {len(todo)} files …", flush=True)
        probe_all(root, files, todo, cache)
    lengths = known_lengths(files, cache)
    same, similar, youtube_only, folder_only, unknown = write_report(videos, loose, lengths, pair_up(videos, loose, lengths))
    print(f"{len(videos)} YouTube videos without an original, {len(loose)} files without a video "
          f"({unknown} lengths unknown).")
    print(f"Same length: {same} · similar title: {similar} · YouTube only: {youtube_only} · folders only: {folder_only}")
    print(f"Report: {REPORT_FILE}")


if __name__ == "__main__":
    main()
