"""
Full-length transcripts of the local copies in media/, on this machine.

analyze_media.py only listens to the first few minutes. This writes the whole
audio of each video to transcripts/<video id>.txt (gitignored), one line per
spoken segment with its start time, for writing titles and descriptions.

Needs ffmpeg, whisper-cli (whisper.cpp) and the whisper model in models/.

    uv run transcribe_media.py            # every video in media/ without a transcript
    uv run transcribe_media.py ID [ID ...]

Safe to re-run: videos that already have a transcript are skipped.
"""

import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).parent
MEDIA_DIR = HERE / "media"
TRANSCRIPTS_DIR = HERE / "transcripts"
WHISPER_MODEL = HERE / "models" / "ggml-large-v3-turbo-q5_0.bin"

SEGMENT = re.compile(r"^\[(\d+):(\d+):(\d+)\.\d+ --> [^\]]+\]\s*(.*)$")
# Whisper fills silence with these.
FILLER = {"", "thank you.", "thank you", "you", "thanks for watching!", "[music]", "(music)", "[silence]"}


def clean_lines(output):
    """'[mm:ss] text' lines from whisper's timestamped output, without filler and repeats."""
    lines, last = [], None
    for raw in output.splitlines():
        match = SEGMENT.match(raw.strip())
        if not match:
            continue
        hours, minutes, seconds, text = match.groups()
        text = text.strip()
        if text.lower() in FILLER or text == last:
            continue
        last = text
        total = int(hours) * 3600 + int(minutes) * 60 + int(seconds)
        lines.append(f"[{total // 60:02d}:{total % 60:02d}] {text}")
    return lines


def transcribe(path):
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / "audio.wav"
        made = subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-i", str(path), "-vn", "-ac", "1", "-ar", "16000", str(wav)],
            capture_output=True, check=False,
        )
        if made.returncode != 0 or not wav.exists():
            return []
        result = subprocess.run(
            ["whisper-cli", "-m", str(WHISPER_MODEL), "-f", str(wav), "-l", "auto", "-np"],
            capture_output=True, text=True, errors="replace", check=False,
        )
        return clean_lines(result.stdout)


def main():
    TRANSCRIPTS_DIR.mkdir(exist_ok=True)
    ids = sys.argv[1:] or sorted(p.stem for p in MEDIA_DIR.glob("*.mp4"))
    todo = [i for i in ids if not (TRANSCRIPTS_DIR / f"{i}.txt").exists()]
    print(f"{len(todo)} to transcribe", flush=True)
    for number, video_id in enumerate(todo, 1):
        path = MEDIA_DIR / f"{video_id}.mp4"
        if not path.exists():
            print(f"[{number}/{len(todo)}] no media: {video_id}", flush=True)
            continue
        start = time.time()
        lines = transcribe(path)
        (TRANSCRIPTS_DIR / f"{video_id}.txt").write_text("\n".join(lines) + "\n")
        print(f"[{number}/{len(todo)}] {video_id}: {len(lines)} lines, {time.time() - start:.0f}s", flush=True)


if __name__ == "__main__":
    main()
