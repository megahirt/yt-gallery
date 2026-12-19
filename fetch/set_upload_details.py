"""
Gives the videos uploaded from the family folders a tidy title, a recording
date and the right visibility, after each YouTube Studio batch.

    uv run fetch_videos.py && uv run export_file_names.py && uv run match_local_files.py
    uv run set_upload_details.py           # shows what would change
    uv run set_upload_details.py --apply   # changes it on YouTube

A video is handled when its file was chosen for upload (decide_uploads.py),
the file is matched to it (by size or name, which YouTube keeps), and it is
still private (as Studio leaves an upload). It gets:

  title           the file name, tidied ("sam_dreams.wmv" → "Sam dreams")
  recording date  a date in the file name, else the file's modified or
                  created date if it falls in that year (and month, if the
                  name has one), else the folder's year (as 1 January,
                  flagged); Thanksgiving or Christmas in the name wins over
                  the file's date
  visibility      unlisted, not made for kids

Each change costs 50 of the 10,000 API units a day, so about 190 videos a day.
A modified date shared by many files across several sections of one folder
(EXPORT_DAY_*) is taken as an export day and ignored. --fix-dates corrects
the dates of uploads tidied before, after a change to these rules.

Needs token_write.json (uv run login_write.py). Writes catalog/upload_details.csv
and keeps every date set, and where it came from, in catalog/upload_dates.csv.
"""

import argparse
import collections
import csv
import datetime
import json
import re
import time

from googleapiclient.discovery import build
from googleapiclient.errors import HttpError

import review
from decide_uploads import load_decisions
from match_local_files import LOCAL_FILES_FILE, VIDEOS_FULL_FILE, folder_year, read_json, stem
from plan_local_names import clean_title
from set_recording_dates import get_credentials

PLAN_FILE = LOCAL_FILES_FILE.parent / "upload_details.csv"
# Every recording date set, and where it came from: the start for a later
# pass over the guessed ones.
DATES_FILE = LOCAL_FILES_FILE.parent / "upload_dates.csv"
CORRECTIONS_FILE = DATES_FILE.parent / "upload_corrections.json"
# A modified date shared by this many files across this many sections of one
# top folder is when they were exported (e.g. for a DVD), not filmed.
EXPORT_DAY_FILES = 9
EXPORT_DAY_SECTIONS = 3
VISIBILITY = "unlisted"


def tidy_title(path):
    """A title from a file name: no extension, underscores or doubled spaces, first letter capital."""
    title = re.sub(r"[_]+", " ", stem(path.rsplit("/", 1)[-1]))
    title = clean_title(" ".join(title.split()))
    return title[:1].upper() + title[1:]


MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]


def month_in(name):
    """The month named in a file name, also when glued to a year ("july09",
    "april09_1"). "May" counts only next to a number, as it is also a word."""
    for match in re.finditer(r"(?i)(?<![a-z])(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)([a-z]*)[\s_.-]*(\d*)", name):
        short, rest, digits = match[1].lower()[:3], match[2].lower(), match[3]
        full = {"jan": "uary", "feb": "ruary", "mar": "ch", "apr": "il", "jun": "e", "jul": "y", "aug": "ust",
                "sep": "tember", "oct": "ober", "nov": "ember", "dec": "ember"}.get(short, "")
        if rest and not (full.startswith(rest) or (short == "sep" and "tember".startswith(rest[1:]))):
            continue
        if short == "may" and not digits:
            continue
        return MONTHS.index(short) + 1
    return None


SEASONS = {"spring": (3, 4, 5), "summer": (6, 7, 8), "fall": (9, 10, 11), "winter": (12, 1, 2)}


def season_in(name):
    """The season named in a file name, if any ("autumn" counts as fall; Spring Hill is a place)."""
    match = re.search(r"(?i)\b(spring(?! hill)|summer|fall|autumn|winter)\b", name.replace("_", " "))
    return match and ("fall" if match[1].lower() == "autumn" else match[1].lower())


def easter(year):
    """Western Easter Sunday (the anonymous Gregorian computus)."""
    a, b, c = year % 19, year // 100, year % 100
    d, e = divmod(b, 4)
    g = (8 * b + 13) // 25
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month, day = divmod(h + l - 7 * m + 114, 31)
    return datetime.date(year, month, day + 1)


def thanksgiving(year):
    """US Thanksgiving: the fourth Thursday of November."""
    first = datetime.date(year, 11, 1)
    return first + datetime.timedelta(days=(3 - first.weekday()) % 7 + 21)


def export_days(files):
    """{(top folder, YYYY-MM-DD)} of modified dates that look like export days."""
    counts, sections = collections.Counter(), collections.defaultdict(set)
    for path, info in files.items():
        parts = path.split("/")
        day = info.get("modified", "")[:10]
        if len(parts) < 2 or "downloaded" in parts or not day:
            continue
        counts[parts[0], day] += 1
        sections[parts[0], day].add(parts[1] if len(parts) > 2 else "")
    return {key for key, count in counts.items()
            if count >= EXPORT_DAY_FILES and len(sections[key]) >= EXPORT_DAY_SECTIONS}


def recording_date(path, info, export=frozenset()):
    """(YYYY-MM-DD, where it came from) for a file in the family folders."""
    name = stem(path.rsplit("/", 1)[-1])
    found = review.date_in(name)
    if found and found[2]:
        return datetime.date(*found).isoformat(), "file name"
    year = (found or (None,))[0] or folder_year(path)
    month = (found[1] if found else None) or month_in(name)
    # A holiday in the name beats the file's date, which is often when the
    # clip was edited or exported rather than filmed.
    if year and re.search(r"(?i)thanksgiving", path):
        return thanksgiving(year).isoformat(), "Thanksgiving in the name"
    if year and re.search(r"(?i)christmas|xmas", path):
        return f"{year}-12-25", "Christmas in the name"
    if year and re.search(r"(?i)easter", name):
        return easter(year).isoformat(), "Easter in the name"
    season = season_in(name)
    file_days = [info.get(label, "")[:10] for label in ("modified", "created")]
    for label, day in zip(("modified", "created"), file_days):
        # With no year in the name or folder, nothing backs up the file's date.
        if (path.split("/")[0], day) in export:
            continue
        if (day and year and int(day[:4]) == year and (not month or int(day[5:7]) == month)
                and (not season or int(day[5:7]) in SEASONS[season])):
            return day, f"file {label} date"
    if year and month:
        return f"{year}-{month:02d}-01", "month in the file name; the day is unknown"
    if year and season:
        return f"{year}-{SEASONS[season][1]:02d}-01", f"{season} in the file name; the day is unknown"
    if year:
        return f"{year}-01-01", "folder year only: check"
    return "", "unknown"


def plan(files, decisions, videos, fix_dates=False, done=frozenset(), corrections={}):
    """Rows for the uploads to tidy: (path, video id, title, date, where the date came from).

    An upload needs tidying while it is private, or if it is listed but its
    title was never tidied (done: the ids tidied before).

    corrections: {id: {"date", "from", "title"}} given by the family; they win.

    With fix_dates, instead the uploads tidied before whose recording date
    is no longer what recording_date gives (only the date is changed).
    """
    export = export_days(files)
    rows = []
    for path, info in sorted(files.items()):
        video = videos.get(info.get("youtube_id"))
        if not (video and info.get("match") in {"size", "name", "id"}
                and decisions.get(path, {}).get("decision") == "upload"):
            continue
        date, source = recording_date(path, info, export)
        known = corrections.get(video["id"], {})
        if known.get("date"):
            date, source = known["date"], known.get("from", "given by the family")
        private = video["status"]["privacyStatus"] == "private"
        title = video["snippet"]["title"]
        todo = private or (video["id"] not in done and title != tidy_title(path))
        current = video.get("recordingDetails", {}).get("recordingDate", "")[:10]
        if (not fix_dates and todo) or (fix_dates and not private and date and date != current):
            rows.append({"path": path, "youtube_id": video["id"], "old_title": video["snippet"]["title"],
                         "title": video["snippet"]["title"] if fix_dates else known.get("title") or tidy_title(path),
                         "recording_date": date, "date_from": source})
    return rows


def update_body(current, row):
    """The videos.update body: the current snippet and status, with our changes."""
    snippet = {key: current["snippet"][key] for key in ("title", "categoryId", "description", "tags", "defaultLanguage")
               if key in current["snippet"]}
    snippet["title"] = row["title"]
    status = {key: current["status"][key] for key in ("embeddable", "license", "publicStatsViewable")
              if key in current["status"]}
    status.update(privacyStatus=VISIBILITY, selfDeclaredMadeForKids=False)
    body = {"id": row["youtube_id"], "snippet": snippet, "status": status}
    if row["recording_date"]:
        body["recordingDetails"] = {"recordingDate": f"{row['recording_date']}T00:00:00Z"}
    return body


def record_date(row):
    """Keep the date set for a video, and where it came from, in DATES_FILE."""
    fields = ["youtube_id", "path", "recording_date", "date_from"]
    rows = {}
    if DATES_FILE.exists():
        with DATES_FILE.open(newline="") as old:
            rows = {r["youtube_id"]: r for r in csv.DictReader(old)}
    rows[row["youtube_id"]] = {key: row[key] for key in fields}
    with DATES_FILE.open("w", newline="") as out:
        writer = csv.DictWriter(out, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows.values())


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--apply", action="store_true", help="change the videos on YouTube")
    parser.add_argument("--fix-dates", action="store_true",
                        help="only correct the recording dates of uploads tidied before")
    parser.add_argument("--skip", nargs="*", default=[], metavar="ID", help="leave these videos for later")
    args = parser.parse_args()
    files = read_json(LOCAL_FILES_FILE, {})["files"]
    videos = {v["id"]: v for v in json.loads(VIDEOS_FULL_FILE.read_text())}
    tidied = set()
    if DATES_FILE.exists():
        with DATES_FILE.open(newline="") as old:
            tidied = {row["youtube_id"] for row in csv.DictReader(old)}
    rows = plan(files, load_decisions(), videos, args.fix_dates, tidied,
                read_json(CORRECTIONS_FILE, {}))
    with PLAN_FILE.open("w", newline="") as out:
        writer = csv.DictWriter(out, fieldnames=["path", "youtube_id", "old_title", "title", "recording_date", "date_from"])
        writer.writeheader()
        writer.writerows(rows)
    for row in rows:
        print(f"{row['recording_date'] or '?':10}  {row['title'][:60]:60}  ({row['date_from']})  {row['youtube_id']}")
    print(f"{len(rows)} videos to tidy. Plan: {PLAN_FILE}")
    if args.skip:
        rows = [row for row in rows if row["youtube_id"] not in args.skip]
        print(f"Leaving out {', '.join(args.skip)}: {len(rows)} left")
    if not args.apply or not rows:
        print("Nothing changed. Run again with --apply to change them on YouTube.")
        return

    youtube = build("youtube", "v3", credentials=get_credentials())
    done = 0
    for row in rows:
        try:
            if args.fix_dates:
                youtube.videos().update(part="recordingDetails", body={
                    "id": row["youtube_id"],
                    "recordingDetails": {"recordingDate": f"{row['recording_date']}T00:00:00Z"}}).execute()
            else:
                current = youtube.videos().list(part="snippet,status", id=row["youtube_id"]).execute()["items"][0]
                youtube.videos().update(part="snippet,status,recordingDetails", body=update_body(current, row)).execute()
            record_date(row)
            done += 1
            print(f"✓ {row['title']}", flush=True)
        except (HttpError, IndexError) as error:
            print(f"✗ {row['title']}: {error}", flush=True)
            if isinstance(error, HttpError) and error.resp.status == 403 and b"quota" in error.content:
                print("Out of API quota for today; run again tomorrow.")
                break
        time.sleep(0.3)
    print(f"Changed {done} of {len(rows)}. Now: uv run fetch_videos.py && uv run make_simple_video_list.py")


if __name__ == "__main__":
    main()
