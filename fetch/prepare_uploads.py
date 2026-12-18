"""
Puts the files chosen for upload (decide_uploads.py) into batch folders of
links, ready to drag into YouTube Studio, which takes 15 files at a time.

    uv run prepare_uploads.py                 # → ~/Desktop/to-upload/batch-01 …
    uv run prepare_uploads.py --download      # also bring the files down from
                                              # OneDrive first, so uploads don't wait
    uv run prepare_uploads.py --to <folder>

The links keep each file's own name (YouTube remembers it, and the size, which
is how match_local_files.py finds the file again after the upload). Files that
already have a YouTube video are left out, so running it again after a batch
leaves only what is still to upload. The folders hold only links: deleting
them deletes nothing else.
"""

import argparse
import json
import shutil
from pathlib import Path

from decide_uploads import DECISIONS_FILE, group_of
from match_local_files import LOCAL_FILES_FILE, read_json

BATCH_SIZE = 15
DEFAULT_TARGET = Path.home() / "Desktop" / "to-upload"


def to_upload(files, decisions):
    """Paths chosen for upload that have no YouTube video yet, folder by folder."""
    return sorted((path for path, choice in decisions.items()
                   if choice.get("decision") == "upload" and path in files and not files[path].get("youtube_id")),
                  key=lambda p: (group_of(p), p))


def batches(paths, size=BATCH_SIZE):
    return [paths[start:start + size] for start in range(0, len(paths), size)]


def link_name(name, taken):
    """The file's own name, or "name (2).ext" if the batch already has one."""
    if name not in taken:
        return name
    base, dot, ext = name.rpartition(".")
    number = 2
    while f"{base} ({number}).{ext}" in taken:
        number += 1
    return f"{base} ({number}).{ext}"


def bring_down(path):
    """Read the whole file, so OneDrive keeps a copy on this Mac."""
    with path.open("rb") as file:
        while file.read(1 << 22):
            pass


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--to", type=Path, default=DEFAULT_TARGET, help="where to make the batch folders")
    parser.add_argument("--download", action="store_true", help="bring the files down from OneDrive first")
    args = parser.parse_args()
    local = read_json(LOCAL_FILES_FILE, {})
    root, files = Path(local["root"]), local["files"]
    paths = to_upload(files, read_json(DECISIONS_FILE, {}))
    if not paths:
        raise SystemExit("Nothing to upload: choose files with decide_uploads.py first.")

    if args.to.exists():
        # Only ever links in here; clear them so a re-run reflects what is left.
        for old in args.to.glob("batch-*"):
            if all(child.is_symlink() for child in old.iterdir()):
                shutil.rmtree(old)
    for number, batch in enumerate(batches(paths), 1):
        folder = args.to / f"batch-{number:02d}"
        folder.mkdir(parents=True, exist_ok=True)
        taken = set()
        for path in batch:
            name = link_name(path.rsplit("/", 1)[-1], taken)
            taken.add(name)
            (folder / name).symlink_to(root / path)
        size = sum(files[p]["size"] for p in batch) / 1e9
        print(f"{folder.name}: {len(batch)} files, {size:.1f} GB — {group_of(batch[0])} … {group_of(batch[-1])}")
    print(f"{len(paths)} files in {len(batches(paths))} batches under {args.to}")

    if args.download:
        for number, path in enumerate(paths, 1):
            full = root / path
            if full.stat().st_blocks == 0:
                print(f"[{number}/{len(paths)}] downloading {path}", flush=True)
                bring_down(full)
        print("All files are on this Mac.")


if __name__ == "__main__":
    main()
