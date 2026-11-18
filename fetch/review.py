"""
A local page for reviewing the proposals from analyze_media.py.

    uv run review.py            # starts the page and opens it in the browser
    uv run review.py --no-open  # just start it

It runs only on this machine (127.0.0.1) and sends nothing anywhere. For each
video you confirm or correct the site, people, places, summary, tags and
recording date. Everything is saved in the private catalog clone (catalog/):

    review.json           what you chose for each video, including drafts
    catalog.json          site, people, places and summary of approved videos
    pending_youtube.json  tags and recording dates of approved videos that
                          differ from YouTube, for a later script to push

Approved tags replace the tags a video has on YouTube. Commit catalog/ to the
private repo whenever you like.
"""

import argparse
import datetime
import json
import os
import re
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import analyze_media as am
from make_simple_video_list import CATALOG_FILE, SITES

HERE = Path(__file__).parent
PAGE_FILE = HERE / "review.html"
REVIEW_FILE = CATALOG_FILE.parent / "review.json"
PENDING_FILE = CATALOG_FILE.parent / "pending_youtube.json"
FILE_NAMES_FILE = CATALOG_FILE.parent / "file_names.json"  # from export_file_names.py
PORT = int(os.environ.get("REVIEW_PORT", "8765"))

SITE_IDS = [site["id"] for site in SITES]
ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
CATALOG_FIELDS = ("site", "people", "places", "summary")
PROPOSAL_FIELDS = ("summary", "tags", "setting", "place", "visible_text", "date_clue", "unsure", "transcript")


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------

def clean_list(value):
    """A list of trimmed, non-empty strings without repeats (any letter case)."""
    if isinstance(value, str):
        value = value.split(",")
    if not isinstance(value, list):
        return []
    result, seen = [], set()
    for item in value:
        text = " ".join(str(item).split())
        if text and text.lower() not in seen:
            seen.add(text.lower())
            result.append(text)
    return result


def clean_state(payload):
    """Validate what the page sent for one video. Raises ValueError if wrong."""
    site = payload.get("site")
    if site not in SITE_IDS:
        raise ValueError(f"Unknown site: {site!r}")
    date = str(payload.get("recordingDate") or "").strip()
    if date:
        datetime.date.fromisoformat(date)  # raises ValueError for a bad date
    return {
        "site": site,
        "people": clean_list(payload.get("people")),
        "places": clean_list(payload.get("places")),
        "summary": " ".join(str(payload.get("summary") or "").split()),
        "tags": clean_list(payload.get("tags")),
        "recordingDate": date,
        "reviewed": bool(payload.get("reviewed")),
    }


def youtube_date(video):
    """The recording date YouTube has for this video, as YYYY-MM-DD or ''."""
    return (video.get("videoDate") or "")[:10]


MONTH = (r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?"
         r"|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)")
MONTH_NUMBERS = {name: number for number, name in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1)}
YEAR = r"((?:19[5-9]|20[0-4])\d)"
# Each pattern says which groups hold the year, month and day (0 = not given).
DATE_PATTERNS = [
    (re.compile(rf"(?<!\d){YEAR}[-_./]?(0[1-9]|1[0-2])[-_./]?([0-3]\d)(?!\d)"), (1, 2, 3)),      # 2022-12-14, 20221214
    (re.compile(rf"(?<!\d)(\d{{1,2}})[-/.](\d{{1,2}})[-/.]{YEAR}(?!\d)"), (3, 1, 2)),            # 12-08-2024
    (re.compile(rf"\b{MONTH}\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?,?\s+{YEAR}(?!\d)", re.I), (3, 1, 2)),  # Aug 13, 2026
    (re.compile(rf"(?<!\d)(\d{{1,2}})(?:st|nd|rd|th)?(?:\s+of)?\s+{MONTH}\.?,?\s+{YEAR}(?!\d)", re.I), (3, 2, 1)),  # 13 August 2026
    (re.compile(rf"\b{MONTH}\.?,?\s+{YEAR}(?!\d)", re.I), (2, 1, 0)),                           # August 2026
    (re.compile(rf"(?<!\d){YEAR}(?!\d)"), (1, 0, 0)),                                           # 2026
]


# A video uploaded within this many days after the month or year it names was
# probably filmed at the end of it (a December trip uploaded in January).
LATE_UPLOAD_DAYS = 45


def date_in(text):
    """The most precise date written in `text`, as (year, month, day).

    Month and day are 0 when the text does not give them. None if no date.
    """
    for pattern, (year_group, month_group, day_group) in DATE_PATTERNS:
        for match in pattern.finditer(text or ""):
            year = int(match[year_group])
            month = match[month_group] if month_group else 0
            if month and not month.isdigit():
                month = MONTH_NUMBERS[month[:3].lower()]
            month, day = int(month), int(match[day_group]) if day_group else 0
            try:
                datetime.date(year, month or 1, day or 1)
            except ValueError:
                continue
            return (year, month, day)
    return None


def guess_date(sources, upload_date, old_footage=False):
    """A recording date to start from, as (YYYY-MM-DD, where it came from).

    `sources` are (label, text) pairs in order of trust, e.g. the title, then
    the file name. A date written out in one of them wins; a month or a year
    alone is combined with the upload date when they agree. With nothing to
    go on, the upload date is the guess, except for digitized old footage.
    Returns ("", "") when there is no sensible guess.
    """
    try:
        upload = datetime.date.fromisoformat((upload_date or "")[:10])
    except ValueError:
        upload = None
    best, best_label = None, ""
    for label, text in sources:
        found = date_in(text)
        if not found:
            continue
        # A video cannot be recorded after it was uploaded.
        if upload and datetime.date(found[0], found[1] or 1, found[2] or 1) > upload:
            continue
        if best is None or sum(map(bool, found)) > sum(map(bool, best)):
            best, best_label = found, label
    if best is None:
        if upload and not old_footage:
            return upload.isoformat(), "the upload date"
        return "", ""
    year, month, day = best
    if day:
        return datetime.date(year, month, day).isoformat(), f"the {best_label}"
    what = "month" if month else "year"
    # The last day of that month or year.
    if month:
        end = datetime.date(year + month // 12, month % 12 + 1, 1) - datetime.timedelta(days=1)
    else:
        end = datetime.date(year, 12, 31)
    if upload and upload <= end:
        return upload.isoformat(), f"the upload date (same {what} as the {best_label})"
    # Uploaded soon after: most likely filmed near the end of that period.
    if upload and (upload - end).days <= LATE_UPLOAD_DAYS:
        return end.isoformat(), f"the end of the {what} in the {best_label} (uploaded just after)"
    return datetime.date(year, month or 1, 1).isoformat(), f"the {what} in the {best_label}; the day is unknown"


def initial_state(video, proposal, entry, date_guess=""):
    """What the page shows for a video nobody has touched yet.

    The catalog wins where it has a value; otherwise the proposal fills in.
    The recording date is YouTube's, or else the guess.
    """
    proposal = proposal or {}
    return {
        "site": entry.get("site") or video.get("site") or SITE_IDS[0],
        "people": clean_list(entry.get("people")),
        "places": clean_list(entry.get("places")) or clean_list([proposal.get("place") or ""]),
        "summary": entry.get("summary") or proposal.get("summary") or "",
        "tags": clean_list(proposal["tags"]) if "tags" in proposal else clean_list(video.get("tags")),
        "recordingDate": youtube_date(video) or date_guess,
        "reviewed": False,
    }


def merge_catalog_entry(entry, state):
    """The catalog entry after approving `state`; other fields are kept."""
    merged = dict(entry)
    for field in CATALOG_FIELDS:
        if state[field]:
            merged[field] = state[field]
        else:
            merged.pop(field, None)
    return merged


def pending_changes(videos, review):
    """Tags and recording dates of approved videos that differ from YouTube."""
    pending = {}
    for video_id, state in sorted(review.items()):
        video = videos.get(video_id)
        if not video or not state.get("reviewed"):
            continue
        change = {}
        if set(state["tags"]) != set(video.get("tags") or []):
            change["tags"] = state["tags"]
        if state["recordingDate"] != youtube_date(video):
            change["recordingDate"] = state["recordingDate"]
        if change:
            pending[video_id] = {"title": video.get("title", ""), **change}
    return pending


def parse_range(header, size):
    """(start, end) for an HTTP Range header, or None to send the whole file."""
    match = re.fullmatch(r"bytes=(\d*)-(\d*)", header or "")
    if not match or not (match[1] or match[2]):
        return None
    if match[1]:
        start = int(match[1])
        end = min(int(match[2]), size - 1) if match[2] else size - 1
    else:
        start, end = max(size - int(match[2]), 0), size - 1
    return (start, end) if start <= end < size else None


# ---------------------------------------------------------------------------
# Files
# ---------------------------------------------------------------------------

LOCK = threading.Lock()


def read_json(path, default):
    return json.loads(path.read_text()) if path.exists() else default


def write_json(path, data):
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(json.dumps(data, indent=2, sort_keys=True, ensure_ascii=False) + "\n")
    temp.replace(path)


def load_proposals():
    proposals = {}
    for path in am.PROPOSALS_DIR.glob("*.json"):
        if ID_RE.match(path.stem):
            proposals[path.stem] = json.loads(path.read_text())
    return proposals


def page_data():
    videos = am.load_videos()
    proposals = load_proposals()
    catalog = read_json(CATALOG_FILE, {})
    review = read_json(REVIEW_FILE, {})
    file_names = read_json(FILE_NAMES_FILE, {})
    items = []
    for video in sorted(videos.values(), key=lambda v: v.get("uploadDate", ""), reverse=True):
        video_id = video["id"]
        proposal = proposals.get(video_id)
        guess, guess_from = "", ""
        if not youtube_date(video):
            guess, guess_from = guess_date(
                [("title", video.get("title", "")),
                 ("file name", file_names.get(video_id, "")),
                 ("playlist name", " / ".join(p["title"] for p in video.get("playlists", []))),
                 ("description", video.get("description", ""))],
                video.get("uploadDate", ""),
                old_footage="old-footage" in ((proposal or {}).get("tags") or []),
            )
        state = review.get(video_id) or initial_state(video, proposal, catalog.get(video_id, {}), guess)
        # A draft saved before there were guesses still gets one.
        if not state["reviewed"] and not state["recordingDate"]:
            state = {**state, "recordingDate": guess}
        items.append({
            "id": video_id,
            "title": video.get("title", ""),
            "url": video.get("url", ""),
            "uploadDate": video.get("uploadDate", "")[:10],
            "duration": video.get("duration") or "",
            "playlists": [p["title"] for p in video.get("playlists", [])],
            "youtubeTags": video.get("tags") or [],
            "youtubeDate": youtube_date(video),
            "dateGuess": guess,
            "dateGuessFrom": guess_from,
            "fileName": file_names.get(video_id, ""),
            "thumbnail": (video.get("thumbnails") or {}).get("high", {}).get("url", ""),
            "hasMedia": (am.MEDIA_DIR / f"{video_id}.mp4").exists(),
            "hasFrame": (am.PROPOSALS_DIR / "frames" / f"{video_id}.jpg").exists(),
            "proposal": {k: proposal.get(k) for k in PROPOSAL_FIELDS} if proposal else None,
            "state": state,
        })
    vocabulary = am.load_vocabulary(am.VOCABULARY_FILE.read_text()) if am.VOCABULARY_FILE.exists() else {}
    return {"sites": [{"id": s["id"], "label": s["label"]} for s in SITES], "vocabulary": vocabulary, "items": items}


def save_states(states):
    """Store the states the page sent ({video id: state}); returns the totals."""
    with LOCK:
        videos = am.load_videos()
        review = read_json(REVIEW_FILE, {})
        catalog = read_json(CATALOG_FILE, {})
        now = datetime.datetime.now().isoformat(timespec="seconds")
        for video_id, payload in states.items():
            if video_id not in videos:
                raise ValueError(f"Unknown video: {video_id!r}")
            state = clean_state(payload)
            review[video_id] = {**state, "updated": now}
            if state["reviewed"]:
                catalog[video_id] = merge_catalog_entry(catalog.get(video_id, {}), state)
        pending = pending_changes(videos, review)
        write_json(REVIEW_FILE, review)
        write_json(CATALOG_FILE, catalog)
        write_json(PENDING_FILE, pending)
        return {"saved": len(states), "pending": len(pending)}


# ---------------------------------------------------------------------------
# Server
# ---------------------------------------------------------------------------

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def local_request(self):
        """Only answer requests addressed to this machine by name.

        This keeps other websites open in the browser from reading or changing
        the data through this server.
        """
        allowed = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
        origin = self.headers.get("Origin")
        return self.headers.get("Host") in allowed and (
            origin is None or origin in {f"http://{host}" for host in allowed}
        )

    def send_body(self, body, content_type, status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, data, status=200):
        self.send_body(json.dumps(data).encode(), "application/json", status)

    def send_file(self, path, content_type):
        if not path.exists():
            return self.send_json({"error": "not found"}, 404)
        size = path.stat().st_size
        span = parse_range(self.headers.get("Range"), size)
        start, end = span or (0, size - 1)
        self.send_response(206 if span else 200)
        self.send_header("Content-Type", content_type)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if span:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        with path.open("rb") as file:
            file.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = file.read(min(left, 1 << 16))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    return
                left -= len(chunk)

    def do_GET(self):
        if not self.local_request():
            return self.send_json({"error": "forbidden"}, 403)
        path = self.path.split("?")[0]
        media = re.fullmatch(r"/(media|frames)/([A-Za-z0-9_-]{11})\.(mp4|jpg)", path)
        if path == "/":
            self.send_body(PAGE_FILE.read_bytes(), "text/html; charset=utf-8")
        elif path == "/api/data":
            self.send_json(page_data())
        elif media and media[1] == "media":
            self.send_file(am.MEDIA_DIR / f"{media[2]}.mp4", "video/mp4")
        elif media:
            self.send_file(am.PROPOSALS_DIR / "frames" / f"{media[2]}.jpg", "image/jpeg")
        else:
            self.send_json({"error": "not found"}, 404)

    def do_POST(self):
        if not self.local_request() or self.headers.get("Content-Type") != "application/json":
            return self.send_json({"error": "forbidden"}, 403)
        if self.path != "/api/save":
            return self.send_json({"error": "not found"}, 404)
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
            self.send_json(save_states(body["states"]))
        except (ValueError, KeyError, TypeError) as error:
            self.send_json({"error": str(error)}, 400)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--no-open", action="store_true", help="do not open the browser")
    args = parser.parse_args()
    if not CATALOG_FILE.parent.exists():
        raise FileNotFoundError(
            f"Catalog folder not found: {CATALOG_FILE.parent}\n"
            "Clone the private catalog repo there first."
        )
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    url = f"http://127.0.0.1:{PORT}/"
    print(f"Review page: {url}  (Ctrl+C to stop)", flush=True)
    if not args.no_open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
