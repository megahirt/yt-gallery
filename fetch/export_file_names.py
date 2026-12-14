"""
Saves the original file name and size of every video to the catalog.

YouTube only tells the channel owner these, the name only for some videos.
catalog/file_names.json: review.py reads it as one more place to find a
recording date (e.g. "PXL_20221214_101945715.mp4").
catalog/file_sizes.json: match_local_files.py matches uploads to the files
in the family folders by size.

    uv run export_file_names.py
"""

import json
from pathlib import Path

from googleapiclient.discovery import build

from fetch_videos import get_credentials
from make_simple_video_list import CATALOG_FILE

HERE = Path(__file__).parent
VIDEOS_FULL_FILE = HERE / "videos_full.json"
OUTPUT_FILE = CATALOG_FILE.parent / "file_names.json"
SIZES_FILE = CATALOG_FILE.parent / "file_sizes.json"


def main():
    youtube = build("youtube", "v3", credentials=get_credentials())
    video_ids = [video["id"] for video in json.loads(VIDEOS_FULL_FILE.read_text())]
    names, sizes = {}, {}
    for start in range(0, len(video_ids), 50):
        response = youtube.videos().list(part="fileDetails", id=",".join(video_ids[start:start + 50])).execute()
        for item in response.get("items", []):
            details = item.get("fileDetails", {})
            if details.get("fileName"):
                names[item["id"]] = details["fileName"]
            if details.get("fileSize"):
                sizes[item["id"]] = int(details["fileSize"])
    OUTPUT_FILE.write_text(json.dumps(names, indent=2, sort_keys=True, ensure_ascii=False) + "\n")
    SIZES_FILE.write_text(json.dumps(sizes, indent=2, sort_keys=True) + "\n")
    print(f"{len(names)} of {len(video_ids)} videos have a file name → {OUTPUT_FILE}")
    print(f"{len(sizes)} of {len(video_ids)} videos have a file size → {SIZES_FILE}")


if __name__ == "__main__":
    main()
