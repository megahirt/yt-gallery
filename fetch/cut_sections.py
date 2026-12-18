"""
Cut sections out of family videos, for example ones YouTube removed.

    uv run cut_sections.py "<file>" ...    # page to mark the sections to cut
    uv run cut_sections.py --apply         # make the edited copies

The page (127.0.0.1:8767) plays a small preview of each file, with a button
for every clip change found in it. You mark the start and end of each section
to leave out; the marks are saved to catalog/cuts.json.

--apply makes a copy of each marked file without those sections, from the
original at high quality (H.264 MP4), in ~/Desktop/to-upload/edited/. The
originals are never changed. Previews go to media/cuts/ (gitignored).

Needs ffmpeg.
"""

import argparse
import hashlib
import json
import os
import re
import subprocess
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from make_simple_video_list import CATALOG_FILE
from match_local_files import LOCAL_FILES_FILE, read_json
from review import write_json

HERE = Path(__file__).parent
PAGE_FILE = HERE / "cut_sections.html"
PREVIEW_DIR = HERE / "media" / "cuts"
CUTS_FILE = CATALOG_FILE.parent / "cuts.json"
OUT_DIR = Path.home() / "Desktop" / "to-upload" / "edited"
PORT = int(os.environ.get("CUT_PORT", "8767"))
SCENE_THRESHOLD = 0.3
ID_IN_NAME = re.compile(r"\s*\[[A-Za-z0-9_-]{11}\]")


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------

def key_of(path):
    return hashlib.sha1(path.encode()).hexdigest()[:16]


def clean_cuts(cuts, duration):
    """Sorted, merged (start, end) pairs inside 0..duration."""
    spans = sorted((max(0.0, float(a)), min(float(duration), float(b)))
                   for a, b in cuts)
    merged = []
    for start, end in spans:
        if end <= start:
            continue
        if merged and start <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], end)
        else:
            merged.append([start, end])
    return [tuple(span) for span in merged]


def keep_spans(cuts, duration, shortest=0.1):
    """The parts of 0..duration that are not cut."""
    keep, at = [], 0.0
    for start, end in clean_cuts(cuts, duration):
        if start - at >= shortest:
            keep.append((at, start))
        at = end
    if duration - at >= shortest:
        keep.append((at, float(duration)))
    return keep


def filter_graph(keep):
    """ffmpeg filter_complex joining the kept spans of input 0."""
    parts, labels = [], []
    for n, (start, end) in enumerate(keep):
        parts.append(f"[0:v]trim=start={start:.3f}:end={end:.3f},setpts=PTS-STARTPTS[v{n}]")
        parts.append(f"[0:a]atrim=start={start:.3f}:end={end:.3f},asetpts=PTS-STARTPTS[a{n}]")
        labels.append(f"[v{n}][a{n}]")
    parts.append(f"{''.join(labels)}concat=n={len(keep)}:v=1:a=1[v][a]")
    return ";".join(parts)


def output_name(path):
    """The edited copy's name: the file's own, without a YouTube ID, as .mp4."""
    return ID_IN_NAME.sub("", Path(path).stem).strip() + ".mp4"


def scene_times(showinfo_log):
    return [round(float(t), 2) for t in re.findall(r"pts_time:([\d.]+)", showinfo_log)]


# ---------------------------------------------------------------------------
# ffmpeg
# ---------------------------------------------------------------------------

def duration_of(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                          "-of", "csv=p=0", str(path)], capture_output=True, text=True, check=True)
    return float(out.stdout.strip())


def make_preview(source, key):
    """A small MP4 the browser can play, and the clip changes found in it."""
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    video, scenes = PREVIEW_DIR / f"{key}.mp4", PREVIEW_DIR / f"{key}.json"
    if not video.exists():
        print(f"  preview: {source.name}", flush=True)
        part = video.with_suffix(".part.mp4")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(source), "-vf", "scale=-2:360",
                        "-c:v", "libx264", "-preset", "veryfast", "-crf", "28",
                        "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", str(part)], check=True)
        part.rename(video)
    if not scenes.exists():
        log = subprocess.run(["ffmpeg", "-v", "info", "-i", str(video), "-an", "-vf",
                              f"select='gt(scene,{SCENE_THRESHOLD})',showinfo", "-f", "null", "-"],
                             capture_output=True, text=True, check=True).stderr
        scenes.write_text(json.dumps({"duration": duration_of(video), "scenes": scene_times(log)}))
    return json.loads(scenes.read_text())


def apply(root, cuts):
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for path, entry in sorted(cuts.items()):
        if not entry.get("cuts"):
            continue
        source = root / path
        duration = duration_of(source)
        keep = keep_spans(entry["cuts"], duration)
        out = OUT_DIR / output_name(path)
        removed = duration - sum(end - start for start, end in keep)
        print(f"{path}: cutting {len(clean_cuts(entry['cuts'], duration))} section(s), "
              f"{removed:.0f}s of {duration:.0f}s -> {out}", flush=True)
        part = out.with_suffix(".part.mp4")
        subprocess.run(["ffmpeg", "-v", "error", "-stats", "-y", "-i", str(source),
                        "-filter_complex", filter_graph(keep), "-map", "[v]", "-map", "[a]",
                        "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p",
                        "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(part)], check=True)
        part.rename(out)
        print(f"  done: {duration_of(out):.1f}s (expected {duration - removed:.1f}s)", flush=True)


# ---------------------------------------------------------------------------
# Server
# ---------------------------------------------------------------------------

class Handler(BaseHTTPRequestHandler):
    videos = {}   # key -> {"path", "duration", "scenes"}

    def log_message(self, *args):
        pass

    def local_request(self):
        allowed = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
        origin = self.headers.get("Origin")
        return self.headers.get("Host") in allowed and (
            origin is None or origin in {f"http://{host}" for host in allowed})

    def send_body(self, body, content_type, status=200, extra=()):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for name, value in extra:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, data, status=200):
        self.send_body(json.dumps(data).encode(), "application/json", status)

    def send_video(self, file):
        """Serves byte ranges, which browsers need to seek."""
        size = file.stat().st_size
        match = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range", ""))
        start, end = 0, size - 1
        if match and match[1]:
            start = int(match[1])
            end = min(int(match[2]), size - 1) if match[2] else size - 1
        with file.open("rb") as f:
            f.seek(start)
            body = f.read(end - start + 1)
        status = 206 if match else 200
        extra = [("Accept-Ranges", "bytes")]
        if match:
            extra.append(("Content-Range", f"bytes {start}-{end}/{size}"))
        self.send_body(body, "video/mp4", status, extra)

    def do_GET(self):
        if not self.local_request():
            return self.send_json({"error": "forbidden"}, 403)
        path = self.path.split("?")[0]
        video = re.fullmatch(r"/video/([0-9a-f]{16})\.mp4", path)
        if path == "/":
            self.send_body(PAGE_FILE.read_bytes(), "text/html; charset=utf-8")
        elif path == "/api/data":
            saved = read_json(CUTS_FILE, {})
            self.send_json([{**info, "key": key, **saved.get(info["path"], {"cuts": [], "done": False})}
                            for key, info in self.videos.items()])
        elif video and video[1] in self.videos:
            self.send_video(PREVIEW_DIR / f"{video[1]}.mp4")
        else:
            self.send_json({"error": "not found"}, 404)

    def do_POST(self):
        if not self.local_request() or self.headers.get("Content-Type") != "application/json":
            return self.send_json({"error": "forbidden"}, 403)
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
            info = self.videos[body["key"]]
            cuts = clean_cuts(body.get("cuts", []), info["duration"])
        except (ValueError, KeyError, TypeError) as error:
            return self.send_json({"error": str(error)}, 400)
        if self.path == "/api/save":
            saved = read_json(CUTS_FILE, {})
            saved[info["path"]] = {"cuts": [list(c) for c in cuts], "done": bool(body.get("done"))}
            write_json(CUTS_FILE, saved)
            self.send_json({"saved": len(cuts)})
        else:
            self.send_json({"error": "not found"}, 404)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("files", nargs="*", help="files in the family folders (default: those in cuts.json)")
    parser.add_argument("--apply", action="store_true", help="make the edited copies")
    parser.add_argument("--no-open", action="store_true", help="do not open the browser")
    args = parser.parse_args()
    root = Path(read_json(LOCAL_FILES_FILE, {})["root"])
    cuts = read_json(CUTS_FILE, {})
    if args.apply:
        return apply(root, cuts)

    paths = []
    for name in args.files or cuts:
        path = Path(name)
        path = path.resolve().relative_to(root) if path.is_absolute() or path.exists() else path
        if not (root / path).exists():
            raise SystemExit(f"Not found: {root / path}")
        paths.append(path.as_posix())
    for path in paths:
        key = key_of(path)
        Handler.videos[key] = {"path": path, **make_preview(root / path, key)}
        cuts.setdefault(path, {"cuts": [], "done": False})
    write_json(CUTS_FILE, cuts)

    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    url = f"http://127.0.0.1:{PORT}/"
    print(f"{len(paths)} files. Page: {url}  (Ctrl+C to stop)", flush=True)
    if not args.no_open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
