"""
Matches the videos in the family folders to the videos on YouTube.

    uv run match_local_files.py --root "/path/to/Videos/family"
    uv run match_local_files.py            # same folder as last time

Only file names, sizes and dates are read, never the contents, so files that
are only in the cloud (OneDrive "Files On-Demand") are not downloaded. Nothing
is renamed or moved.

A file is matched to a YouTube video, most certain first, by:
  id     the file name already holds the ID, like "Day 1 [abc123XYZ_0].mp4"
  size   the exact size of the file that was uploaded (YouTube keeps it)
  name   the name of the file that was uploaded, ignoring case and punctuation
  title  the video title looks like the file name and the years agree
         (a guess: listed for checking, and not renamed)

Writes to the private catalog clone:
  local_files.json         every file, with its dates and match
  rename_plan.csv          files to get their YouTube ID in the name
  local_match_report.md    what matched, what is only on YouTube, what is
                           only in the folders

Needs catalog/file_sizes.json and file_names.json (export_file_names.py).
"""

import argparse
import collections
import csv
import datetime
import difflib
import json
import os
import re
from pathlib import Path

from make_simple_video_list import CATALOG_FILE, SITE_TAGS, DEFAULT_SITE

HERE = Path(__file__).parent
VIDEOS_FULL_FILE = HERE / "videos_full.json"
CATALOG_DIR = CATALOG_FILE.parent
SIZES_FILE = CATALOG_DIR / "file_sizes.json"
NAMES_FILE = CATALOG_DIR / "file_names.json"
LOCAL_FILES_FILE = CATALOG_DIR / "local_files.json"
RENAME_PLAN_FILE = CATALOG_DIR / "rename_plan.csv"
REPORT_FILE = CATALOG_DIR / "local_match_report.md"

VIDEO_EXTENSIONS = {"3g2", "3gp", "avi", "m2t", "m2ts", "m4v", "mkv", "mov", "mp4", "mpg", "mpeg", "mts", "webm", "wmv"}
ID_IN_NAME = re.compile(r"\s*\[([A-Za-z0-9_-]{11})\](?=\.[^.]+$)")
YEAR = re.compile(r"(?<!\d)(19[5-9]\d|20[0-4]\d)(?!\d)")
TITLE_MATCH_MIN = 0.7
# The order of trust, for the report.
MATCH_KINDS = ["id", "size", "name", "title"]


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------

def normalise(text):
    """Lower case, letters and digits only, single spaces."""
    return " ".join(re.sub(r"[^0-9a-z]+", " ", text.lower()).split())


def stem(name):
    """The file name without its extension and without an ID in brackets."""
    name = ID_IN_NAME.sub("", name)
    return name.rsplit(".", 1)[0] if "." in name else name


def id_in_name(name):
    match = ID_IN_NAME.search(name)
    return match[1] if match else None


def with_id(name, video_id):
    """The file name with the ID added before the extension."""
    base, dot, ext = name.rpartition(".")
    if not dot:
        return f"{name} [{video_id}]"
    return f"{base.rstrip()} [{video_id}].{ext}"


def folder_year(path):
    """The year of the top-level folder ("2009 DVD/x.wmv" → 2009), or None."""
    found = YEAR.match(path.split("/")[0])
    return int(found[1]) if found else None


def years_agree(path, video):
    """Whether a file's folder fits a video's upload year or a year in its title.

    Files outside a year folder pass.
    """
    year = folder_year(path)
    if year is None:
        return True
    title_years = {int(y) for y in YEAR.findall(video["title"])}
    return year == video["uploadYear"] or year in title_years


def path_score(title, path):
    """How well a title covers a file's folders and name together.

    For files named only "day 1.mkv" inside a folder "lakes": every word of
    "lakes day 1" is in "summer lakes trip 2023 day 1", which scores 0.9.
    The year folder is left out, and at least three words must be there, so
    "day 1" alone matches nothing.
    """
    parts = path.split("/")
    if folder_year(path) is not None:
        parts = parts[1:]
    words = normalise(" ".join(parts[:-1] + [stem(parts[-1])])).split()
    title_words = set(title.split())
    if len(words) >= 3 and all(word in title_words for word in words):
        return 0.9
    return difflib.SequenceMatcher(None, title, " ".join(words)).ratio()


def match_files(files, videos, sizes, names, chosen=frozenset()):
    """{path: (video id, kind, score)} for every file that matches a video.

    files:  {path: size}
    videos: {id: {"title", "uploadYear"}}
    sizes:  {id: size of the uploaded file}
    names:  {id: name of the uploaded file}
    chosen: paths chosen for upload, which settles ties between identical copies
    """
    matches = {}
    for path in files:
        video_id = id_in_name(path.rsplit("/", 1)[-1])
        if video_id in videos:
            matches[path] = (video_id, "id", 1.0)

    by_size = collections.defaultdict(list)
    by_name = collections.defaultdict(list)
    for path, size in files.items():
        if path not in matches:
            by_size[size].append(path)
            by_name[normalise(stem(path.rsplit("/", 1)[-1]))].append(path)
    for video_id, size in sizes.items():
        same = [path for path in by_size.get(size, []) if path not in matches]
        if len(same) > 1:
            # Copies of one file: the one whose name is the uploaded name or the title.
            wanted = {normalise(stem(names.get(video_id, ""))), normalise(videos.get(video_id, {}).get("title", ""))}
            same = [path for path in same if normalise(stem(path.rsplit("/", 1)[-1])) in wanted]
            if len(same) > 1:
                same = [path for path in same if path in chosen]
        if video_id in videos and len(same) == 1:
            matches[same[0]] = (video_id, "size", 1.0)
    for video_id, name in names.items():
        found = by_name.get(normalise(stem(name)), [])
        if video_id in videos and len(found) == 1 and found[0] not in matches:
            matches[found[0]] = (video_id, "name", 1.0)

    # The rest by title. Each video and each file is used at most once, best
    # scores first.
    matched_ids = {video_id for video_id, _, _ in matches.values()}
    candidates = []
    for video_id, video in videos.items():
        if video_id in matched_ids:
            continue
        title = normalise(video["title"])
        for path in files:
            if path in matches:
                continue
            file_title = normalise(stem(path.rsplit("/", 1)[-1]))
            score = max(difflib.SequenceMatcher(None, title, file_title).ratio(), path_score(title, path))
            if score >= TITLE_MATCH_MIN and (title == file_title or years_agree(path, video)):
                candidates.append((round(score, 2), video_id, path))
    for score, video_id, path in sorted(candidates, key=lambda c: (-c[0], c[1], c[2])):
        if video_id not in matched_ids and path not in matches:
            # Identical copies with the same name tie on size; the title
            # picks one, and the size still proves it.
            kind = "size" if sizes.get(video_id) == files[path] else "title"
            matches[path] = (video_id, kind, 1.0 if kind == "size" else score)
            matched_ids.add(video_id)
    return matches


def site_of(video_full, catalog):
    """The site a video belongs to, by the same rule as the published lists."""
    entry_site = catalog.get(video_full["id"], {}).get("site")
    if entry_site:
        return entry_site
    tags = video_full["snippet"].get("tags") or []
    for site, site_tags in SITE_TAGS.items():
        if any(tag in tags for tag in site_tags):
            return site
    return DEFAULT_SITE


# ---------------------------------------------------------------------------
# Files
# ---------------------------------------------------------------------------

def scan(root):
    """{relative path: file details} for every video under root (stat only)."""
    found = {}
    for folder, dirs, names in os.walk(root):
        dirs[:] = sorted(d for d in dirs if not d.startswith("."))
        for name in sorted(names):
            if name.rsplit(".", 1)[-1].lower() not in VIDEO_EXTENSIONS or name.startswith("."):
                continue
            path = Path(folder) / name
            info = path.stat()
            found[path.relative_to(root).as_posix()] = {
                "size": info.st_size,
                "created": datetime.datetime.fromtimestamp(info.st_birthtime).isoformat(timespec="seconds"),
                "modified": datetime.datetime.fromtimestamp(info.st_mtime).isoformat(timespec="seconds"),
            }
    return found


def read_json(path, default):
    return json.loads(path.read_text()) if path.exists() else default


def gigabytes(size):
    return f"{size / 1e9:.1f} GB"


def write_report(root, files, matches, videos_full, catalog):
    by_id = {video["id"]: video for video in videos_full}
    kinds = collections.Counter(kind for _, kind, _ in matches.values())
    matched_ids = collections.defaultdict(list)
    for path, (video_id, kind, score) in matches.items():
        matched_ids[video_id].append(path)
    youtube_only = [v for v in videos_full if v["id"] not in matched_ids]
    local_only = [path for path in files if path not in matches]
    lines = [
        "# Family folders and YouTube",
        "",
        f"Folder: `{root}` · scanned {datetime.date.today()} · {len(files)} video files, "
        f"{gigabytes(sum(f['size'] for f in files.values()))}",
        "",
        "| | Videos |",
        "|---|---|",
        f"| Files matched to YouTube | {len(matches)} |",
        *[f"| … by {kind} | {kinds[kind]} |" for kind in MATCH_KINDS if kinds[kind]],
        f"| On YouTube, not in the folders | {len(youtube_only)} |",
        f"| In the folders, not on YouTube | {len(local_only)} |",
        "",
    ]

    guesses = sorted((p for p, m in matches.items() if m[1] == "title"), key=lambda p: -matches[p][2])
    lines += ["## Please check: matched by title only", "",
              "Not renamed until confirmed.", "",
              "| Score | YouTube title | File |", "|---|---|---|"]
    lines += [f"| {matches[p][2]} | {by_id[matches[p][0]]['snippet']['title']} | `{p}` |" for p in guesses]

    several = {video_id: paths for video_id, paths in matched_ids.items() if len(paths) > 1}
    if several:
        lines += ["", "## One video, several files", "",
                  "Probably the same video in two formats or folders.", ""]
        for video_id, paths in sorted(several.items()):
            lines.append(f"- {by_id[video_id]['snippet']['title']} ({video_id}): "
                         + ", ".join(f"`{p}`" for p in paths))

    by_site = collections.defaultdict(list)
    for video in youtube_only:
        by_site[site_of(video, catalog)].append(video)
    lines += ["", "## On YouTube, not in the folders", ""]
    for site, site_videos in sorted(by_site.items()):
        lines += [f"### {site} ({len(site_videos)})", "", "| Uploaded | Title | ID | Privacy |", "|---|---|---|---|"]
        for video in sorted(site_videos, key=lambda v: v["snippet"]["publishedAt"]):
            snippet = video["snippet"]
            lines.append(f"| {snippet['publishedAt'][:10]} | {snippet['title']} | {video['id']} "
                         f"| {video['status']['privacyStatus']} |")
        lines.append("")

    per_folder = collections.Counter(path.split("/")[0] for path in local_only)
    lines += ["## In the folders, not on YouTube", "", "| Folder | Files |", "|---|---|"]
    lines += [f"| {folder} | {count} |" for folder, count in sorted(per_folder.items())]
    REPORT_FILE.write_text("\n".join(lines) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--root", help="the family videos folder (remembered for next time)")
    args = parser.parse_args()
    previous = read_json(LOCAL_FILES_FILE, {})
    root = Path(args.root or previous.get("root") or "")
    if not str(root) or not root.is_dir():
        raise SystemExit("Give the family videos folder with --root.")
    for needed in (VIDEOS_FULL_FILE, SIZES_FILE, NAMES_FILE):
        if not needed.exists():
            raise SystemExit(f"{needed} not found. Run fetch_videos.py and export_file_names.py first.")

    videos_full = json.loads(VIDEOS_FULL_FILE.read_text())
    videos = {v["id"]: {"title": v["snippet"]["title"], "uploadYear": int(v["snippet"]["publishedAt"][:4])}
              for v in videos_full}
    sizes = {k: int(v) for k, v in read_json(SIZES_FILE, {}).items()}
    names = read_json(NAMES_FILE, {})
    catalog = read_json(CATALOG_FILE, {})

    print(f"Scanning {root} …", flush=True)
    files = scan(root)
    chosen = {path for path, entry in read_json(CATALOG_DIR / "upload_decisions.json", {}).items()
              if entry.get("decision") == "upload"}
    matches = match_files({path: info["size"] for path, info in files.items()}, videos, sizes, names, chosen)

    for path, info in files.items():
        if path in matches:
            video_id, kind, score = matches[path]
            info.update(youtube_id=video_id, match=kind, **({"score": score} if kind == "title" else {}))
    LOCAL_FILES_FILE.write_text(json.dumps(
        {"root": str(root), "scanned": datetime.datetime.now().isoformat(timespec="seconds"), "files": files},
        indent=1, sort_keys=True, ensure_ascii=False) + "\n")

    renames = [(path, with_id(path.rsplit("/", 1)[-1], video_id), video_id, kind)
               for path, (video_id, kind, _) in sorted(matches.items())
               if kind != "title" and not id_in_name(path.rsplit("/", 1)[-1])]
    with RENAME_PLAN_FILE.open("w", newline="") as out:
        writer = csv.writer(out)
        writer.writerow(["path", "new_name", "youtube_id", "matched_by"])
        writer.writerows(renames)

    write_report(root, files, matches, videos_full, catalog)
    kinds = collections.Counter(kind for _, kind, _ in matches.values())
    print(f"{len(files)} files; {len(matches)} matched ({', '.join(f'{kinds[k]} by {k}' for k in MATCH_KINDS)}); "
          f"{len(renames)} to rename")
    print(f"Report: {REPORT_FILE}")


if __name__ == "__main__":
    main()
