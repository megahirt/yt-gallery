"""
Saves the original file name of every video to catalog/file_names.json.

YouTube only tells the channel owner these names, and only for some videos.
review.py reads them as one more place to find a recording date
(e.g. "PXL_20221214_101945715.mp4").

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


def main():
    youtube = build("youtube", "v3", credentials=get_credentials())
    video_ids = [video["id"] for video in json.loads(VIDEOS_FULL_FILE.read_text())]
    names = {}
    for start in range(0, len(video_ids), 50):
        response = youtube.videos().list(part="fileDetails", id=",".join(video_ids[start:start + 50])).execute()
        for item in response.get("items", []):
            name = item.get("fileDetails", {}).get("fileName")
            if name:
                names[item["id"]] = name
    OUTPUT_FILE.write_text(json.dumps(names, indent=2, sort_keys=True, ensure_ascii=False) + "\n")
    print(f"{len(names)} of {len(video_ids)} videos have a file name → {OUTPUT_FILE}")


if __name__ == "__main__":
    main()
