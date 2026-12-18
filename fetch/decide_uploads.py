"""
A local page for deciding which family folder videos go up to YouTube.

    uv run find_gaps.py           # first: which files have no YouTube video
    uv run decide_uploads.py      # makes thumbnails, starts the page, opens it

It lists every file in the family folders that has no YouTube video, by
folder, with a thumbnail, its length, size and dates. For each file (or a
whole folder at once) you choose Upload, Skip or Later. Likely duplicates and
clips that are rarely wanted (intros, outtakes) come with a suggestion.

Nothing is downloaded: thumbnails come from Quick Look, which asks OneDrive
for them, and lengths come from catalog/local_durations.json. It runs only on
this machine (127.0.0.1). Choices are saved to catalog/upload_decisions.json.
"""

import argparse
import collections
import csv
import datetime
import hashlib
import json
import os
import re
import subprocess
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from find_gaps import DURATIONS_FILE, known_lengths, sides
from make_simple_video_list import CATALOG_FILE
from match_local_files import LOCAL_FILES_FILE, VIDEOS_FULL_FILE, normalise, read_json, stem
from review import write_json

HERE = Path(__file__).parent
PAGE_FILE = HERE / "decide_uploads.html"
THUMBS_DIR = HERE / "thumbs"
THUMBNAILER = HERE / "thumbnails.swift"
DECISIONS_FILE = CATALOG_FILE.parent / "upload_decisions.json"
PORT = int(os.environ.get("DECIDE_PORT", "8766"))

DECISIONS = ("upload", "skip", "later")
# Folders and words for clips that are usually not wanted on their own.
SKIP_FOLDERS = {"intros"}
SKIP_WORDS = {"outtakes"}
RAW_WORDS = {"uncut", "unedited", "raw"}
EDITED_WORDS = {"highlights", "edited"}
THUMB_KEY = re.compile(r"^[0-9a-f]{16}$")
# More bytes per second than any family camera records: the length is wrong.
MAX_BYTES_PER_SECOND = 15e6


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------

def thumb_key(path):
    return hashlib.sha1(path.encode()).hexdigest()[:16]


def name_key(path):
    """The file name without extension, case, punctuation or a trailing copy number."""
    name = normalise(stem(path.rsplit("/", 1)[-1]))
    return re.sub(r"\s*\(?\d\)?$", "", name) or name


def words(path):
    return set(normalise(stem(path.rsplit("/", 1)[-1])).split())


def same_video(a, b, files, lengths):
    """Whether two files look like copies of one video."""
    if files[a]["size"] == files[b]["size"]:
        return True
    la, lb = lengths.get(a), lengths.get(b)
    return name_key(a) == name_key(b) and (la is None or lb is None or abs(la - lb) <= 1)


def keeper(paths, files):
    """Of several copies, the one to keep: the biggest, then the deepest folder (a sorted DVD menu)."""
    return max(paths, key=lambda p: (files[p]["size"], p.count("/"), p))


def suggestions(paths, files, lengths):
    """{path: (suggestion, reason)} for the files a suggestion is worth making for."""
    found = {}
    groups = collections.defaultdict(list)
    for path in paths:
        groups[name_key(path)].append(path)
        groups[("size", files[path]["size"])].append(path)
    for group in groups.values():
        copies = [p for p in group if any(same_video(p, q, files, lengths) for q in group if q != p)]
        if len(copies) > 1:
            keep = keeper(copies, files)
            for path in copies:
                if path != keep and path not in found:
                    found[path] = ("skip", f"copy of {keep}")
    by_folder = collections.defaultdict(list)
    for path in paths:
        by_folder[path.rsplit("/", 1)[0] if "/" in path else ""].append(path)
    for path in paths:
        if path in found:
            continue
        folders = set(normalise(" ".join(path.split("/")[:-1])).split())
        name = normalise(stem(path.rsplit("/", 1)[-1])).split()
        is_intro = name[-1:] == ["intro"] and name[-2:-1] != ["with"]
        if folders & SKIP_FOLDERS or words(path) & SKIP_WORDS or is_intro:
            found[path] = ("skip", "an intro or outtakes")
        elif words(path) & RAW_WORDS:
            siblings = by_folder[path.rsplit("/", 1)[0] if "/" in path else ""]
            edited = [p for p in siblings if p != path and words(p) & EDITED_WORDS
                      and (words(p) - EDITED_WORDS) & (words(path) - RAW_WORDS)]
            if edited:
                found[path] = ("later", f"uncut version of {edited[0].rsplit('/', 1)[-1]}")
    return found


def group_of(path):
    """The folder a file is listed under: the top folder and the next one."""
    parts = path.split("/")[:-1]
    return "/".join(parts[:2]) if parts else "(top)"


def plausible_length(seconds, size):
    """The length, or None when it cannot be right for a file this big."""
    if not seconds or size / seconds > MAX_BYTES_PER_SECOND:
        return None
    return seconds


def entries(paths, files, lengths, decisions):
    hints = suggestions(paths, files, lengths)
    rows = []
    for path in sorted(paths):
        info = files[path]
        suggestion, reason = hints.get(path, ("", ""))
        rows.append({
            "path": path,
            "name": path.rsplit("/", 1)[-1],
            "group": group_of(path),
            "seconds": plausible_length(lengths.get(path), info["size"]),
            "size": info["size"],
            "created": info.get("created", ""),
            "modified": info.get("modified", ""),
            "thumb": thumb_key(path),
            "suggestion": suggestion,
            "reason": reason,
            "decision": decisions.get(path, {}).get("decision", ""),
        })
    return rows


def follow_renames(decisions, renames):
    """The decisions keyed by each file's current path, after renames (old path, new path)."""
    current = dict(decisions)
    for old, new in renames:
        if old in current and new not in current:
            current[new] = current.pop(old)
    return current


def load_decisions():
    """Saved decisions, keyed by current paths (files renamed since keep theirs)."""
    log = DECISIONS_FILE.parent / "rename_log.csv"
    renames = []
    if log.exists():
        with log.open(newline="") as rows:
            renames = [(row["old_path"], row["new_path"]) for row in csv.DictReader(rows)]
    return follow_renames(read_json(DECISIONS_FILE, {}), renames)


def clean_decisions(payload, known_paths):
    """{path: {"decision"}} from what the page sent, keeping only known paths and choices."""
    cleaned = {}
    for path, decision in payload.items():
        if path in known_paths and decision in DECISIONS:
            cleaned[path] = decision
        elif path in known_paths and decision == "":
            cleaned[path] = ""
    return cleaned


# ---------------------------------------------------------------------------
# Data
# ---------------------------------------------------------------------------

def load():
    local = read_json(LOCAL_FILES_FILE, {})
    if not local:
        raise SystemExit("Run `uv run match_local_files.py --root <folder>` first.")
    files = local["files"]
    _, loose = sides(files, json.loads(VIDEOS_FULL_FILE.read_text()), read_json(CATALOG_FILE, {}))
    lengths = known_lengths(files, read_json(DURATIONS_FILE, {}))
    return Path(local["root"]), files, loose, lengths


def make_thumbnails(root, paths):
    """Thumbnails for the files that have none yet, in a background process.

    A file Quick Look has no thumbnail for gets an empty <key>.none marker, so
    it is not asked for again.
    """
    THUMBS_DIR.mkdir(exist_ok=True)
    todo = [p for p in paths if not (THUMBS_DIR / f"{thumb_key(p)}.jpg").exists()
            and not (THUMBS_DIR / f"{thumb_key(p)}.none").exists()]
    if not todo:
        return None
    print(f"Making {len(todo)} thumbnails (they appear on the page as they are ready) …", flush=True)
    lines = "".join(f"{root / p}\t{THUMBS_DIR / thumb_key(p)}.jpg\n" for p in todo)
    process = subprocess.Popen(["swift", str(THUMBNAILER)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)

    def run():
        process.stdin.write(lines)
        process.stdin.close()
        for line in process.stdout:
            status, _, target = line.rstrip("\n").partition(" ")
            if status == "fail":
                Path(target).with_suffix(".none").touch()
        process.wait()

    threading.Thread(target=run, daemon=True).start()
    return process


# ---------------------------------------------------------------------------
# Server
# ---------------------------------------------------------------------------

class Handler(BaseHTTPRequestHandler):
    root = files = loose = lengths = thumbnailer = None

    def log_message(self, *args):
        pass

    def local_request(self):
        """Only answer requests addressed to this machine by name (see review.py)."""
        allowed = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
        origin = self.headers.get("Origin")
        return self.headers.get("Host") in allowed and (
            origin is None or origin in {f"http://{host}" for host in allowed})

    def send_body(self, body, content_type, status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, data, status=200):
        self.send_body(json.dumps(data).encode(), "application/json", status)

    def do_GET(self):
        if not self.local_request():
            return self.send_json({"error": "forbidden"}, 403)
        path = self.path.split("?")[0]
        thumb = re.fullmatch(r"/thumbs/([0-9a-f]{16})\.jpg", path)
        if path == "/":
            self.send_body(PAGE_FILE.read_bytes(), "text/html; charset=utf-8")
        elif path == "/api/data":
            decisions = read_json(DECISIONS_FILE, {})
            making = self.thumbnailer is not None and self.thumbnailer.poll() is None
            rows = entries(self.loose, self.files, self.lengths, decisions)
            for row in rows:
                row["thumbReady"] = (THUMBS_DIR / f"{row['thumb']}.jpg").exists()
            self.send_json({"root": str(self.root), "makingThumbnails": making, "files": rows})
        elif thumb and (THUMBS_DIR / f"{thumb[1]}.jpg").exists():
            self.send_body((THUMBS_DIR / f"{thumb[1]}.jpg").read_bytes(), "image/jpeg")
        else:
            self.send_json({"error": "not found"}, 404)

    def do_POST(self):
        if not self.local_request() or self.headers.get("Content-Type") != "application/json":
            return self.send_json({"error": "forbidden"}, 403)
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
        except ValueError as error:
            return self.send_json({"error": str(error)}, 400)
        if self.path == "/api/save":
            decisions = read_json(DECISIONS_FILE, {})
            now = datetime.datetime.now().isoformat(timespec="seconds")
            for path, decision in clean_decisions(body.get("decisions", {}), set(self.loose)).items():
                if decision:
                    decisions[path] = {"decision": decision, "when": now}
                else:
                    decisions.pop(path, None)
            write_json(DECISIONS_FILE, decisions)
            self.send_json({"saved": len(decisions)})
        elif self.path == "/api/reveal" and body.get("path") in set(self.loose):
            # Shows the file in Finder, where Quick Look (space) plays it;
            # OneDrive then downloads just that one.
            subprocess.run(["open", "-R", str(self.root / body["path"])], check=False)
            self.send_json({"ok": True})
        else:
            self.send_json({"error": "not found"}, 404)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--no-open", action="store_true", help="do not open the browser")
    args = parser.parse_args()
    Handler.root, Handler.files, Handler.loose, Handler.lengths = load()
    Handler.thumbnailer = make_thumbnails(Handler.root, Handler.loose)
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    url = f"http://127.0.0.1:{PORT}/"
    print(f"{len(Handler.loose)} files to decide. Page: {url}  (Ctrl+C to stop)", flush=True)
    if not args.no_open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
