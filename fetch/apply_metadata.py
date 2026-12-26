"""
Pushes new titles, descriptions and recording dates from the catalog to YouTube.

The new metadata lives in catalog/metadata.json, keyed by video ID:

    {"title": "...", "description": "...",
     "date": "2009-07" | "2009-07-23" | "2009" | null, "date_from": "why we think so",
     "date_about": "2009-07" (a closer guess, only used to sort the gallery),
     "keep_title": false, "keep_description": false}

A partial date is sent to YouTube as the first day of its month or year, and
its precision is kept in the catalog so the gallery can show just "July 2009".
A "keep_" flag leaves that field as it is on YouTube. Dates the family gave
(catalog/upload_corrections.json) are never changed.

Before a video is first changed its current title, description and recording
date are saved in catalog/original_metadata.json, so any change can be undone.
What has been sent is kept in catalog/metadata_applied.json, so a run that
stops (YouTube allows about 190 updates a day) carries on where it left off.

Only the snippet and recording date are sent: privacy and other settings are
not touched.

    uv run apply_metadata.py               # show what would change
    uv run apply_metadata.py --apply       # change it, until the daily quota runs out
    uv run apply_metadata.py --apply --wait   # keep going across days
    uv run apply_metadata.py --restore ID  # put a video's original metadata back
"""

import argparse
import datetime
import json
import sys
import time
import zoneinfo
from pathlib import Path

from googleapiclient.discovery import build
from googleapiclient.errors import HttpError

from set_recording_dates import get_credentials

HERE = Path(__file__).parent
CATALOG_DIR = HERE / "catalog"
METADATA_FILE = CATALOG_DIR / "metadata.json"
ORIGINALS_FILE = CATALOG_DIR / "original_metadata.json"
APPLIED_FILE = CATALOG_DIR / "metadata_applied.json"
CORRECTIONS_FILE = CATALOG_DIR / "upload_corrections.json"

MAX_TITLE = 100
MAX_DESCRIPTION_BYTES = 5000
PACIFIC = zoneinfo.ZoneInfo("America/Los_Angeles")


class QuotaExceeded(Exception):
    pass


def read_json(path, default):
    return json.loads(path.read_text()) if path.exists() else default


def write_json(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False, sort_keys=True) + "\n")


def precision(date):
    """'year', 'month' or 'day' for '2009', '2009-07' or '2009-07-23'; None for no date."""
    if not date:
        return None
    return {1: "year", 2: "month", 3: "day"}[len(date.split("-"))]


def full_date(date):
    """The RFC 3339 recording date YouTube takes: missing month and day become 01."""
    parts = date.split("-") + ["01", "01"]
    year, month, day = parts[:3]
    datetime.date(int(year), int(month), int(day))  # raises on a bad date
    return f"{year}-{month}-{day}T00:00:00Z"


def clean_title(title):
    """YouTube refuses < and > in titles and cuts them at 100 characters."""
    title = " ".join(title.replace("<", "").replace(">", "").split())
    return title if len(title) <= MAX_TITLE else title[:MAX_TITLE - 1].rstrip() + "…"


def clean_description(text):
    text = text.replace("<", "").replace(">", "").strip()
    while len(text.encode()) > MAX_DESCRIPTION_BYTES:
        text = text[:-50]
    return text


def wanted(entry, family_dates, video_id):
    """The title, description and date this entry asks for (None = leave as is)."""
    title = None if entry.get("keep_title") or not entry.get("title") else clean_title(entry["title"])
    description = None if entry.get("keep_description") or entry.get("description") is None \
        else clean_description(entry["description"])
    date = None if video_id in family_dates or not entry.get("date") else entry["date"]
    return title, description, date


def update_body(current, title, description, date):
    """The videos.update body for parts snippet (and recordingDetails if a date is given)."""
    snippet = {key: current["snippet"][key] for key in ("title", "categoryId", "description", "tags", "defaultLanguage")
               if key in current["snippet"]}
    if title is not None:
        snippet["title"] = title
    if description is not None:
        snippet["description"] = description
    body = {"id": current["id"], "snippet": snippet}
    if date:
        body["recordingDetails"] = {"recordingDate": full_date(date)}
    return body


def pending(metadata, applied, family_dates, include_unchecked=False):
    """IDs whose wanted metadata differs from what was last sent.

    Entries drafted from the file name alone ("basis": "title only") wait until
    they have been checked against the video, unless include_unchecked.
    """
    todo = []
    for video_id, entry in metadata.items():
        if entry.get("basis") and not include_unchecked:
            continue
        title, description, date = wanted(entry, family_dates, video_id)
        sent = applied.get(video_id, {})
        if (title, description, date) != (sent.get("title"), sent.get("description"), sent.get("date")):
            todo.append(video_id)
    return todo


def is_quota_error(error):
    return isinstance(error, HttpError) and error.resp.status == 403 and b"quota" in error.content.lower()


def seconds_until_reset(now=None):
    """YouTube's quota resets at midnight Pacific time; wait a few minutes past it."""
    now = now or datetime.datetime.now(PACIFIC)
    tomorrow = (now + datetime.timedelta(days=1)).replace(hour=0, minute=10, second=0, microsecond=0)
    return (tomorrow - now).total_seconds()


def apply_all(youtube, metadata, family_dates, include_unchecked=False):
    originals = read_json(ORIGINALS_FILE, {})
    applied = read_json(APPLIED_FILE, {})
    todo = pending(metadata, applied, family_dates, include_unchecked)
    print(f"{len(todo)} videos to update", flush=True)
    for number, video_id in enumerate(todo, 1):
        title, description, date = wanted(metadata[video_id], family_dates, video_id)
        try:
            items = youtube.videos().list(id=video_id, part="snippet,recordingDetails").execute()["items"]
            if not items:
                print(f"[{number}/{len(todo)}] gone from YouTube: {video_id}", flush=True)
                applied[video_id] = {"title": title, "description": description, "date": date, "gone": True}
                continue
            current = items[0]
            if video_id not in originals:
                originals[video_id] = {
                    "title": current["snippet"]["title"],
                    "description": current["snippet"].get("description", ""),
                    "recordingDate": (current.get("recordingDetails") or {}).get("recordingDate"),
                    "saved": datetime.datetime.now().isoformat(timespec="seconds"),
                }
                write_json(ORIGINALS_FILE, originals)
            parts = "snippet,recordingDetails" if date else "snippet"
            youtube.videos().update(part=parts, body=update_body(current, title, description, date)).execute()
        except HttpError as error:
            if is_quota_error(error):
                raise QuotaExceeded() from error
            print(f"[{number}/{len(todo)}] FAILED {video_id}: {error}", flush=True)
            continue
        applied[video_id] = {"title": title, "description": description, "date": date,
                             "when": datetime.datetime.now().isoformat(timespec="seconds")}
        write_json(APPLIED_FILE, applied)
        print(f"[{number}/{len(todo)}] {video_id}: {title or '(title kept)'}", flush=True)
    write_json(APPLIED_FILE, applied)
    return len(todo)


def restore(youtube, video_id):
    original = read_json(ORIGINALS_FILE, {}).get(video_id)
    if not original:
        raise SystemExit(f"No saved original for {video_id}")
    current = youtube.videos().list(id=video_id, part="snippet,recordingDetails").execute()["items"][0]
    date = (original.get("recordingDate") or "")[:10] or None
    youtube.videos().update(part="snippet,recordingDetails" if date else "snippet",
                            body=update_body(current, original["title"], original["description"], date)).execute()
    applied = read_json(APPLIED_FILE, {})
    applied.pop(video_id, None)
    write_json(APPLIED_FILE, applied)
    print(f"Restored {video_id}: {original['title']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--apply", action="store_true", help="change the videos on YouTube")
    parser.add_argument("--wait", action="store_true", help="when the daily quota runs out, wait for it and go on")
    parser.add_argument("--restore", metavar="ID", help="put this video's original metadata back")
    parser.add_argument("--include-unchecked", action="store_true",
                        help='also send entries marked "basis": "title only"')
    args = parser.parse_args()
    family_dates = {i for i, c in read_json(CORRECTIONS_FILE, {}).items() if c.get("date")}
    metadata = read_json(METADATA_FILE, {})

    if not args.apply and not args.restore:
        todo = pending(metadata, read_json(APPLIED_FILE, {}), family_dates, args.include_unchecked)
        for video_id in todo:
            title, _, date = wanted(metadata[video_id], family_dates, video_id)
            print(f"{video_id}  {date or '-':10}  {title or '(title kept)'}")
        print(f"{len(todo)} videos would change. Run again with --apply.")
        return

    youtube = build("youtube", "v3", credentials=get_credentials())
    if args.restore:
        return restore(youtube, args.restore)
    while True:
        try:
            apply_all(youtube, metadata, family_dates, args.include_unchecked)
            print("All done.")
            return
        except QuotaExceeded:
            if not args.wait:
                print("YouTube's daily quota is used up. Run again tomorrow (or use --wait).")
                sys.exit(2)
            wait = seconds_until_reset()
            print(f"Quota used up; waiting {wait / 3600:.1f} h for it to reset.", flush=True)
            time.sleep(wait)
            youtube = build("youtube", "v3", credentials=get_credentials())
            metadata = read_json(METADATA_FILE, {})


if __name__ == "__main__":
    main()
