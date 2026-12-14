"""
Checks the family files from recent years against YouTube by their pictures,
and proposes a consistent name for every one of them.

    uv run plan_local_names.py                 # folders 2022 and newer
    uv run plan_local_names.py --since 2020

Run match_local_files.py first. For each file in a year folder from --since on:

1. Is it on YouTube? Files already matched by ID or size are taken as they
   are. The rest (unmatched, or matched by title only) are opened: their
   length and five frames are compared with the YouTube copies in media/.
   This reads the files, so OneDrive downloads the ones only in the cloud.
2. A name: "YYYY-MM-DD Title [ID].ext", or "YYYY-MM-DD Title.ext" for a file
   that is not on YouTube. The title is the YouTube title; for files not on
   YouTube the local model (Ollama) watches the video and proposes one. The
   date is the best guess of when it was filmed (see `name_date`).

Writes catalog/name_plan.csv (for `rename_local_files.py --plan`) and
catalog/name_plan.md for reading. Renames nothing.
"""

import argparse
import csv
import datetime
import hashlib
import html
import json
import random
import re
import subprocess
import unicodedata
from pathlib import Path

import analyze_media as am
import review
from make_simple_video_list import _DURATION_RE
from match_local_files import CATALOG_DIR, LOCAL_FILES_FILE, folder_year, id_in_name, stem

HERE = Path(__file__).parent
VIDEOS_FULL_FILE = HERE / "videos_full.json"
FINGERPRINTS_FILE = am.PROPOSALS_DIR / "fingerprints.json"
LOCAL_PROPOSALS_DIR = am.PROPOSALS_DIR / "local"
PLAN_FILE = CATALOG_DIR / "name_plan.csv"
PLAN_REPORT = CATALOG_DIR / "name_plan.md"

FRACTIONS = (0.15, 0.35, 0.5, 0.65, 0.85)
SAME_PICTURE = 10        # mean differing bits (of 64) per frame for "the same video"
PROBABLE_PICTURE = 20    # close enough when the title already points at that video
OFFSETS = (0, -1, 1, -2, 2, -4, 4)  # seconds: edits often shift the timing a little
LENGTH_SLACK = 0.02      # durations may differ by 2% (or 2 seconds)
TITLE_EXAMPLES = 25
MAX_TITLE = 120


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------

def iso_seconds(iso_duration):
    match = _DURATION_RE.match(iso_duration or "")
    if not match:
        return 0
    days, hours, minutes, seconds = (int(part or 0) for part in match.groups())
    return ((days * 24 + hours) * 60 + minutes) * 60 + seconds


def similar_length(a, b):
    return abs(a - b) <= max(2.0, LENGTH_SLACK * max(a, b))


def hamming(a, b):
    return bin(a ^ b).count("1")


def picture_distance(prints_a, prints_b):
    """Mean differing bits per frame between two lists of frame hashes."""
    pairs = [(a, b) for a, b in zip(prints_a, prints_b) if a is not None and b is not None]
    if not pairs:
        return 64.0
    return sum(hamming(a, b) for a, b in pairs) / len(pairs)


def dhash(pixels):
    """64-bit difference hash of a 9x8 grayscale image (72 bytes, row by row)."""
    bits = 0
    for row in range(8):
        for col in range(8):
            bits = (bits << 1) | (pixels[row * 9 + col] > pixels[row * 9 + col + 1])
    return bits


def clean_title(title, date=""):
    """A title that is safe and tidy as part of a file name."""
    title = html.unescape(title)
    if date:
        # The same day written in the title is redundant next to the date in front.
        year, month, day = date.split("-")
        for pattern in (date, rf"{int(month)}[-/. ]0?{int(day)}[-/. ]{year}", rf"0?{int(day)}[-/. ]0?{int(month)}[-/. ]{year}"):
            title = re.sub(rf"(?<!\d){pattern}(?!\d)" if pattern != date else re.escape(date), " ", title)
    title = title.replace(":", " -").replace("：", " -")
    title = re.sub(r'[\\/*?"<>|]', "-", title)
    title = "".join(ch for ch in title if unicodedata.category(ch)[0] not in {"S", "C"} or ch in "-+&#%")
    title = re.sub(r"\(\s*\)|\[\s*\]", "", title)
    title = " ".join(title.split()).strip(" -.,")
    return title[:MAX_TITLE].rstrip(" -.,") or "Untitled"


def name_date(path, info, video=None):
    """(YYYY-MM-DD, where it came from): the best guess of when it was filmed.

    1. a full date in the file name or the YouTube title
    2. the file's modified date, then its created date, if they fall in the
       folder's year and not after the upload
    3. the upload date, if it falls in the folder's year
    4. the modified date anyway (flagged)
    """
    upload = (video or {}).get("uploadDate", "")[:10]
    year = folder_year(path)
    for label, text in (("file name", stem(path.rsplit("/", 1)[-1])), ("YouTube title", (video or {}).get("title", ""))):
        found = review.date_in(text)
        if found and found[2] and (not upload or datetime.date(*found).isoformat() <= upload):
            return datetime.date(*found).isoformat(), label
    for label in ("modified", "created"):
        day = info.get(label, "")[:10]
        if day and (year is None or int(day[:4]) == year) and (not upload or day <= upload):
            return day, f"file {label} date"
    if upload and (year is None or int(upload[:4]) == year):
        return upload, "upload date"
    return info.get("modified", "")[:10], "file modified date (outside the folder year: check)"


def with_original(proposed, original):
    """The model's title, followed by the old file name unless it adds nothing."""
    original_words = set(re.findall(r"[a-z0-9]+", original.lower()))
    if not original_words or original_words <= set(re.findall(r"[a-z0-9]+", proposed.lower())):
        return proposed
    return f"{proposed} ({original})"


def with_event(path, title):
    """Files in a "talent show" folder all start "<year> talent show - "."""
    folders = path.lower().split("/")[:-1]
    if "talent show" not in folders or "talent night" in title.lower():
        return title
    year = folder_year(path)
    rest = re.sub(r"(?i)(\b\d{4}\s+)?talent show(\s+\d{4})?\b", " ", title)
    rest = " ".join(rest.split()).strip(" -–—:")
    return f"{year or ''} talent show - {rest}".strip()


def new_name(path, date, title, video_id=None):
    ext = path.rsplit(".", 1)[-1].lower()
    title = clean_title(title, date)
    return f"{date} {title} [{video_id}].{ext}" if video_id else f"{date} {title}.{ext}"


def title_prompt(path, proposal, examples):
    return f"""You are naming a family video file. Propose a short, plain title for it in the same style as these titles of other family videos:
{chr(10).join('- ' + t for t in examples)}

What we know about this video:
File: {path}
Summary: {proposal.get('summary', '')}
Place: {proposal.get('place', '')}
Text on screen: {proposal.get('visible_text', '')}
Start of the transcript: {proposal.get('transcript', '')[:600]}

Rules: at most 60 characters; no date and no file extension; keep the meaning of the current file name where it is informative; use names only if the file name, folder or transcript gives them.
Reply with one JSON object: {{"title": "..."}}"""


# ---------------------------------------------------------------------------
# Media
# ---------------------------------------------------------------------------

def frame_hash(path, seconds):
    result = subprocess.run(
        ["ffmpeg", "-v", "error", "-ss", f"{max(seconds, 0):.2f}", "-i", str(path), "-frames:v", "1",
         "-vf", "scale=9:8,format=gray", "-f", "rawvideo", "-"],
        capture_output=True, check=False,
    )
    return dhash(result.stdout) if len(result.stdout) == 72 else None


def fingerprints(path, duration):
    """Frame hashes at FRACTIONS of the video (None where a frame fails)."""
    return [frame_hash(path, duration * fraction) for fraction in FRACTIONS]


def shifted_distance(prints, path, duration):
    """Like picture_distance, but each frame is compared with the YouTube copy
    at the same point and a few seconds either side, keeping the closest."""
    total, counted = 0, 0
    for fraction, mine in zip(FRACTIONS, prints):
        if mine is None:
            continue
        best = None
        for offset in OFFSETS:
            theirs = frame_hash(path, duration * fraction + offset)
            if theirs is not None:
                best = hamming(mine, theirs) if best is None else min(best, hamming(mine, theirs))
            if best == 0:
                break
        if best is not None:
            total, counted = total + best, counted + 1
    return total / counted if counted else 64.0


def youtube_prints(video_id, seconds, cache):
    if video_id not in cache:
        copy = am.MEDIA_DIR / f"{video_id}.mp4"
        cache[video_id] = fingerprints(copy, seconds) if copy.exists() else None
        FINGERPRINTS_FILE.write_text(json.dumps(cache))
    return cache[video_id]


def ask_title(prompt):
    """A text-only question to the local model."""
    import urllib.request
    body = {"model": am.MODEL, "stream": False, "think": False,
            "options": {"temperature": 0.3, "num_predict": 80},
            "messages": [{"role": "user", "content": prompt}]}
    request = urllib.request.Request(f"{am.OLLAMA_URL}/api/chat", json.dumps(body).encode(),
                                     {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=120) as response:
        reply = json.load(response)["message"]["content"]
    return str(am.parse_reply(reply).get("title", "")).strip()


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--since", type=int, default=2022, help="first year folder to include")
    args = parser.parse_args()

    local = json.loads(LOCAL_FILES_FILE.read_text())
    root = Path(local["root"])
    full = json.loads(VIDEOS_FULL_FILE.read_text())
    videos = {v["id"]: {"id": v["id"], "title": v["snippet"]["title"], "description": v["snippet"].get("description", ""),
                        "uploadDate": v["snippet"]["publishedAt"], "seconds": iso_seconds(v["contentDetails"]["duration"]),
                        "playlists": []} for v in full}
    family_titles = [v["title"] for v in videos.values()]
    cache = review.read_json(FINGERPRINTS_FILE, {})
    vocabulary = am.load_vocabulary(am.VOCABULARY_FILE.read_text())
    LOCAL_PROPOSALS_DIR.mkdir(parents=True, exist_ok=True)

    selected = {p: i for p, i in sorted(local["files"].items()) if (folder_year(p) or 0) >= args.since}
    rows = []
    for number, (path, info) in enumerate(selected.items(), 1):
        video_id, kind = info.get("youtube_id"), info.get("match")
        check = ""
        if kind not in ("id", "size", "name"):
            print(f"[{number}/{len(selected)}] checking {path}", flush=True)
            full_path = root / path
            seconds = am.probe_duration(full_path)
            prints = fingerprints(full_path, seconds)
            best = None
            for candidate in videos.values():
                if similar_length(seconds, candidate["seconds"]):
                    theirs = youtube_prints(candidate["id"], candidate["seconds"], cache)
                    if theirs:
                        distance = picture_distance(prints, theirs)
                        if best is None or distance < best[0]:
                            best = (distance, candidate["id"])
            if best and best[0] > SAME_PICTURE:
                # A closer look at the nearest video, allowing for shifted timing.
                copy = am.MEDIA_DIR / f"{best[1]}.mp4"
                best = (min(best[0], shifted_distance(prints, copy, videos[best[1]]["seconds"])), best[1])
            if best and best[0] <= SAME_PICTURE:
                check = f"same pictures as {best[1]} ({best[0]:.1f})"
                if video_id and video_id != best[1]:
                    check += f"; the title match said {video_id}"
                video_id, kind = best[1], "pictures"
            elif best and video_id == best[1] and best[0] <= PROBABLE_PICTURE:
                check = f"probably {video_id}: the title matches and its pictures are the closest ({best[0]:.1f})"
                kind = "title + pictures"
            else:
                if video_id:
                    check = f"title match {video_id} NOT confirmed by the pictures"
                else:
                    check = "not on YouTube"
                video_id, kind = None, "none"
                if best:
                    check += f" (nearest {best[1]}, {best[0]:.1f})"
        video = videos.get(video_id) if video_id else None
        date, date_from = name_date(path, info, video)
        if video:
            title, title_from = video["title"], "YouTube title"
        else:
            key = hashlib.sha1(path.encode()).hexdigest()[:12]
            cached = LOCAL_PROPOSALS_DIR / f"{key}.json"
            if cached.exists():
                proposal = json.loads(cached.read_text())
            else:
                print(f"    analysing {path}", flush=True)
                proposal = am.analyze({"title": stem(path.rsplit('/', 1)[-1])}, vocabulary,
                                      path=root / path, frame_name=f"local-{key}")
                examples = random.Random(path).sample(family_titles, min(TITLE_EXAMPLES, len(family_titles)))
                proposal["proposed_title"] = ask_title(title_prompt(path, proposal, examples))
                proposal["path"] = path
                cached.write_text(json.dumps(proposal, indent=2, ensure_ascii=False))
            proposed = proposal.get("proposed_title", "")
            usable = proposed and not re.search(r"\[|\]|\bname\b|unknown|untitled", proposed, re.I)
            original = stem(path.rsplit("/", 1)[-1])
            title = with_original(proposed, original) if usable else original
            title_from = "model + file name" if usable else "file name"
        title = with_event(path, title)
        # An ID already in the name stays, even if it is not one of this
        # channel's videos (a download of someone else's, or a deleted upload).
        name = new_name(path, date, title, video_id or id_in_name(path.rsplit("/", 1)[-1]))
        rows.append({"path": path, "new_name": name, "youtube_id": video_id or "", "matched_by": kind or "",
                     "date_from": date_from, "title_from": title_from, "check": check})

    # Two files in one folder must not get the same name.
    taken = {}
    for row in rows:
        folder = row["path"].rsplit("/", 1)[0]
        base, ext = row["new_name"].rsplit(".", 1)
        count = taken.get((folder, row["new_name"].lower()), 0)
        taken[(folder, row["new_name"].lower())] = count + 1
        if count:
            row["new_name"] = f"{base} ({count + 1}).{ext}"

    with PLAN_FILE.open("w", newline="") as out:
        writer = csv.DictWriter(out, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(r for r in rows if r["new_name"] != r["path"].rsplit("/", 1)[-1])
    write_plan_report(rows)
    print(f"{len(rows)} files; plan → {PLAN_FILE}; report → {PLAN_REPORT}")


def write_plan_report(rows):
    on_youtube = sum(1 for r in rows if r["youtube_id"])
    lines = ["# Proposed names", "",
             f"{len(rows)} files · {on_youtube} on YouTube · {len(rows) - on_youtube} not on YouTube", ""]
    seen = {}
    for r in rows:
        if r["youtube_id"]:
            seen.setdefault(r["youtube_id"], []).append(r["path"])
    for r in rows:
        others = [p for p in seen.get(r["youtube_id"], []) if p != r["path"]]
        if others:
            r["check"] = (r["check"] + "; " if r["check"] else "") + "same video as " + ", ".join(f"`{p}`" for p in others)
    flagged = [r for r in rows if any(word in r["check"] for word in ("NOT", "probably", "title match said", "same video as"))
               or "check" in r["date_from"]]
    if flagged:
        lines += ["## Look at these first", "", "| File | Proposed | Why |", "|---|---|---|"]
        lines += [f"| `{r['path']}` | {r['new_name']} | {r['check'] or r['date_from']} |" for r in flagged]
        lines.append("")
    folder = None
    for r in rows:
        here = r["path"].rsplit("/", 1)[0]
        if here != folder:
            folder = here
            lines += ["", f"## {folder}", "", "| Now | Proposed | Date from | Matched by |", "|---|---|---|---|"]
        lines.append(f"| {r['path'].rsplit('/', 1)[-1]} | {r['new_name']} | {r['date_from']} | "
                     f"{r['matched_by'] or '—'}{' (' + r['check'] + ')' if r['check'] else ''} |")
    PLAN_REPORT.write_text("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
