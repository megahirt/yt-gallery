"""
Sets the finished thumbnail pictures on YouTube.

Pictures are named <video ID>.jpg and live in thumbnails/primary/ at the top of
the repo (gitignored: they show the family). Pictures in thumbnails/later/ are
sent after all of those.

Before a video's thumbnail is replaced, the one it has now is saved in
thumbnails/original/. YouTube also keeps its own automatic choices in Studio.
What has been sent is kept in catalog/thumbnails_applied.json, so a run that
stops carries on where it left off, and a changed picture is sent again.

Each one costs 50 of the 10,000 daily quota units. At most 180 are sent a day,
which leaves enough for the site's daily update from YouTube. YouTube also has a
limit of its own on custom thumbnails (about 100 a day, YouTube Studio included);
when it says so, --wait tries again every three hours.

    uv run upload_thumbnails.py                  # show what would be sent
    uv run upload_thumbnails.py --apply          # send one day's worth
    uv run upload_thumbnails.py --apply --wait   # keep going across days
    uv run upload_thumbnails.py --apply --limit 1
"""

import argparse
import datetime
import hashlib
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from googleapiclient.http import MediaFileUpload

from apply_metadata import CATALOG_DIR, PACIFIC, is_quota_error, read_json, seconds_until_reset, write_json
from set_recording_dates import get_credentials

HERE = Path(__file__).parent
THUMBNAILS_DIR = HERE.parent / "thumbnails"
APPLIED_FILE = CATALOG_DIR / "thumbnails_applied.json"
MAX_BYTES = 2 * 1024 * 1024
MAX_FAILURES = 5
PER_DAY = 180
LIMIT_WAIT = 3 * 3600  # seconds until the next try after YouTube's thumbnail limit


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()[:16]


def pending(thumbnails_dir, applied):
    """[(video id, picture)] not sent yet in this form; primary/ first, then later/."""
    found = {}
    for folder in ("primary", "later"):
        for path in sorted((thumbnails_dir / folder).glob("*.jpg")):
            found.setdefault(path.stem, path)
    return [(video_id, path) for video_id, path in found.items()
            if applied.get(video_id, {}).get("sha") != digest(path)]


def sent_today(applied, now=None):
    """How many were sent since YouTube's quota was last reset (midnight Pacific)."""
    now = now or datetime.datetime.now(PACIFIC)
    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
    return sum(datetime.datetime.fromisoformat(entry["when"]).astimezone(PACIFIC) >= midnight
               for entry in applied.values())


def save_original(video_id, folder):
    """Keep the thumbnail the video has now. True when there is a copy."""
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / f"{video_id}.jpg"
    if target.exists():
        return True
    for name in ("maxresdefault", "sddefault", "hqdefault"):
        try:
            with urllib.request.urlopen(f"https://i.ytimg.com/vi/{video_id}/{name}.jpg", timeout=30) as response:
                data = response.read()
        except urllib.error.HTTPError as error:
            if error.code == 404:
                continue
            raise
        target.write_bytes(data)
        return True
    return False


def is_thumbnail_limit(error):
    """YouTube's own limit on custom thumbnails, separate from the API quota."""
    return isinstance(error, HttpError) and error.resp.status == 429


def is_retryable(error):
    return not isinstance(error, HttpError) or error.resp.status in (500, 502, 503, 504)


def send_all(youtube, todo, applied, thumbnails_dir, sleep=time.sleep):
    """Send each picture. Returns (sent, failed ids, why it stopped: "quota", "limit" or None)."""
    sent, failed = 0, []
    for number, (video_id, path) in enumerate(todo, 1):
        label = f"[{number}/{len(todo)}] {video_id}"
        if path.stat().st_size > MAX_BYTES:
            print(f"{label}: over 2 MB, skipped", flush=True)
            failed.append(video_id)
            continue
        for attempt in range(4):
            try:
                if video_id not in applied and not save_original(video_id, thumbnails_dir / "original"):
                    raise RuntimeError("no copy of the current thumbnail could be saved")
                youtube.thumbnails().set(
                    videoId=video_id, media_body=MediaFileUpload(str(path), mimetype="image/jpeg")).execute()
                break
            except (HttpError, OSError, RuntimeError) as error:
                if is_quota_error(error):
                    return sent, failed, "quota"
                if is_thumbnail_limit(error):
                    return sent, failed, "limit"
                if isinstance(error, RuntimeError) or not is_retryable(error) or attempt == 3:
                    print(f"{label}: FAILED {error}", flush=True)
                    failed.append(video_id)
                    break
                sleep(20 * 2 ** attempt)
        if video_id in failed:
            if sent == 0 and len(failed) >= MAX_FAILURES:
                raise SystemExit("The first few all failed, so stopping. Is the channel verified for custom thumbnails?")
            continue
        sent += 1
        applied[video_id] = {"sha": digest(path), "when": datetime.datetime.now().isoformat(timespec="seconds")}
        write_json(APPLIED_FILE, applied)
        print(f"{label}: sent", flush=True)
    return sent, failed, None


def main():
    parser = argparse.ArgumentParser(description=__doc__.strip().split("\n")[0])
    parser.add_argument("--apply", action="store_true", help="set the thumbnails on YouTube")
    parser.add_argument("--wait", action="store_true", help="when the daily quota runs out, wait for it and go on")
    parser.add_argument("--limit", type=int, help="send at most this many")
    args = parser.parse_args()

    while True:
        applied = read_json(APPLIED_FILE, {})
        todo = pending(THUMBNAILS_DIR, applied)[:args.limit]
        print(f"{len(todo)} thumbnails to send, {len(applied)} already sent", flush=True)
        if not args.apply:
            print("Run again with --apply.")
            return
        room = max(0, PER_DAY - sent_today(applied))
        youtube = build("youtube", "v3", credentials=get_credentials())
        sent, failed, stopped = send_all(youtube, todo[:room], applied, THUMBNAILS_DIR)
        if not stopped and len(todo) > room:
            stopped = "quota"
        print(f"{sent} sent, {len(failed)} failed {' '.join(failed)}", flush=True)
        if not stopped:
            return
        if not args.wait:
            print("That is all for today. Run again tomorrow (or use --wait).")
            sys.exit(2)
        wait = LIMIT_WAIT if stopped == "limit" else seconds_until_reset()
        reset = time.time() + wait
        reason = "YouTube's thumbnail limit is reached" if stopped == "limit" else "All for today"
        print(f"{reason}; trying again in {wait / 3600:.1f} h.", flush=True)
        while time.time() < reset:  # short naps, so a sleeping computer doesn't stretch the wait
            time.sleep(60)


if __name__ == "__main__":
    main()
