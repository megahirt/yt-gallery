"""
A local page for deciding which collections are on which site.

    uv run make_simple_video_list.py   # first: the current videos
    uv run decide_sites.py             # starts the page and opens it

The first column has every collection of the base site, which always has them
all. Drag one to Nana and Papa, Barton Family or Cousins to put it on that site
too, or tick the sites on its card. Those sites show all the videos in their
collections. Collections with only work videos belong to /work and aren't here.

It runs only on this machine (127.0.0.1). Every change is saved right away to
catalog/site_collections.json, which make_simple_video_list.py reads. The live
sites follow at the next deploy, once the catalog is committed and pushed.
"""

import argparse
import json
import os
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import make_simple_video_list as msl
from review import write_json

HERE = Path(__file__).parent
PAGE_FILE = HERE / "decide_sites.html"
PORT = int(os.environ.get("DECIDE_SITES_PORT", "8768"))

BASE = msl.SITES[0]
PICKS = [site for site in msl.SITES if site.get("picks")]
SAVE_LOCK = threading.Lock()


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------

def state(videos, collections, placement):
    """What the page shows: the sites with their video counts, and every collection."""
    by_id = {video["id"]: video for video in videos}
    on = msl.sites_for_videos(videos, collections, placement)
    cards = []
    for collection in collections:
        members = [by_id[v] for v in collection["videos"] if v in by_id]
        chosen = placement.get(collection["id"], [])
        if not members or not (chosen or any(v["site"] == BASE["id"] for v in members)):
            continue
        cards.append({
            "id": collection["id"],
            "title": collection["title"],
            "kind": collection.get("kind", "other"),
            "description": collection.get("description", ""),
            "count": len(members),
            "thumb": ((members[0].get("thumbnails") or {}).get("high") or {}).get("url"),
            "titles": [video["title"] for video in members],
            "sites": [site["id"] for site in PICKS if site["id"] in chosen],
        })
    return {
        "sites": [{
            "id": site["id"], "label": site["label"], "path": msl.site_paths()[site["id"]], "base": site is BASE,
            "videos": sum(site["id"] in sites for sites in on.values()),
        } for site in [BASE, *PICKS]],
        "collections": cards,
    }


def place(placement, collection_id, sites, collections):
    """The placement with one collection put on exactly these extra sites."""
    if collection_id not in {c["id"] for c in collections}:
        raise ValueError(f"unknown collection: {collection_id}")
    if not isinstance(sites, list) or any(site not in msl.PICK_SITES for site in sites):
        raise ValueError(f"unknown site in {sites}")
    rest = {c: s for c, s in placement.items() if c != collection_id}
    chosen = [site for site in msl.PICK_SITES if site in sites]
    return {**rest, collection_id: chosen} if chosen else rest


# ---------------------------------------------------------------------------
# Server
# ---------------------------------------------------------------------------

def load_videos():
    """Every video on any site, once."""
    videos = {}
    for site in msl.SITES:
        path = msl.site_output_file(site["id"])
        if path.exists():
            for video in json.loads(path.read_text()):
                videos[video["id"]] = video
    if not videos:
        raise SystemExit("Run `uv run make_simple_video_list.py` first.")
    return list(videos.values())


class Handler(BaseHTTPRequestHandler):
    videos = []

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
        if path == "/":
            self.send_body(PAGE_FILE.read_bytes(), "text/html; charset=utf-8")
        elif path == "/api/data":
            self.send_json(state(self.videos, msl.load_collections(), msl.load_site_collections()))
        else:
            self.send_json({"error": "not found"}, 404)

    def do_POST(self):
        if not self.local_request() or self.headers.get("Content-Type") != "application/json":
            return self.send_json({"error": "forbidden"}, 403)
        if self.path != "/api/place":
            return self.send_json({"error": "not found"}, 404)
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
            with SAVE_LOCK:
                collections = msl.load_collections()
                placement = place(msl.load_site_collections(), body.get("id"), body.get("sites"), collections)
                write_json(msl.SITE_COLLECTIONS_FILE, placement)
        except (ValueError, AttributeError) as error:
            return self.send_json({"error": str(error)}, 400)
        self.send_json(state(self.videos, collections, placement))


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--no-open", action="store_true", help="do not open the browser")
    args = parser.parse_args()
    Handler.videos = load_videos()
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    url = f"http://127.0.0.1:{PORT}/"
    print(f"Page: {url}  (Ctrl+C to stop)", flush=True)
    if not args.no_open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
