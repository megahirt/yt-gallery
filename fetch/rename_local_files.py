"""
Adds the YouTube ID to the names of the family files that match a video.

    uv run rename_local_files.py           # shows the plan (rename_plan.csv)
    uv run rename_local_files.py --apply   # renames, and logs every rename
    uv run rename_local_files.py --undo    # puts the logged names back
    uv run rename_local_files.py --plan catalog/name_plan.csv [--apply]

The plan comes from match_local_files.py and only holds certain matches (by
ID, size or uploaded file name), never guesses by title. A rename only
changes the name, so files that are only in the cloud are not downloaded.
Run match_local_files.py again afterwards.
"""

import argparse
import csv
import datetime
import json
from pathlib import Path

from match_local_files import LOCAL_FILES_FILE, RENAME_PLAN_FILE

LOG_FILE = RENAME_PLAN_FILE.parent / "rename_log.csv"


def read_plan(path):
    with path.open(newline="") as rows:
        return list(csv.DictReader(rows))


def check(root, plan):
    """(ok rows, problems): a row is ok when its file is there and the new name is free."""
    ok, problems = [], []
    for row in plan:
        source = root / row["path"]
        target = source.with_name(row["new_name"])
        if not source.exists():
            problems.append(f"missing: {row['path']}")
        elif target.exists():
            problems.append(f"name taken: {target.relative_to(root)}")
        elif "/" in row["new_name"]:
            problems.append(f"bad name: {row['new_name']}")
        else:
            ok.append((source, target))
    return ok, problems


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--apply", action="store_true", help="rename the files")
    group.add_argument("--undo", action="store_true", help="put back the names in the log")
    parser.add_argument("--plan", type=Path, default=RENAME_PLAN_FILE,
                        help="the plan to use (e.g. catalog/name_plan.csv from plan_local_names.py)")
    args = parser.parse_args()
    root = Path(json.loads(LOCAL_FILES_FILE.read_text())["root"])

    if args.undo:
        logged = read_plan(LOG_FILE) if LOG_FILE.exists() else []
        undone = 0
        for row in reversed(logged):
            renamed, original = root / row["new_path"], root / row["old_path"]
            if renamed.exists() and not original.exists():
                renamed.rename(original)
                undone += 1
        LOG_FILE.rename(LOG_FILE.with_suffix(".undone.csv")) if logged else None
        print(f"Put back {undone} of {len(logged)} names.")
        return

    ok, problems = check(root, read_plan(args.plan))
    for source, target in ok:
        print(f"{source.relative_to(root)}  →  {target.name}")
    for problem in problems:
        print(f"SKIP {problem}")
    print(f"{len(ok)} to rename, {len(problems)} skipped.")
    if not args.apply:
        print("Nothing changed. Run again with --apply to rename.")
        return

    new_log = not LOG_FILE.exists()
    with LOG_FILE.open("a", newline="") as log:
        writer = csv.writer(log)
        if new_log:
            writer.writerow(["when", "old_path", "new_path"])
        for source, target in ok:
            source.rename(target)
            writer.writerow([datetime.datetime.now().isoformat(timespec="seconds"),
                             source.relative_to(root).as_posix(), target.relative_to(root).as_posix()])
            log.flush()
    print(f"Renamed {len(ok)} files. Log: {LOG_FILE}. Now run match_local_files.py again.")


if __name__ == "__main__":
    main()
