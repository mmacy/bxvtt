#!/usr/bin/env python3
"""Copy SQLite databases into a new timestamped directory, and keep only the newest copies.

The bxvtt and bxvtt-bxapi container units run this before their containers start, so a database has a copy from
before every image update. It uses SQLite's online backup, so it is safe while the other server is running.

Usage:
    bxvtt-backup --dest DIR [--keep N] [--keep-days N] [--min-interval SECONDS] DATABASE...

Older units pass bxapi.db even after an image update. Any of the three bxapi names selects the current database.
Copy each earlier layout too if the host played there after conversion or the conversion record is missing.

It skips a database file that doesn't exist yet, such as on the first start. When the newest copy in DIR is younger
than --min-interval, it copies nothing. It keeps the --keep newest copies and the newest copy of each of the last
--keep-days days, so a unit that restarts again and again can't push out every copy from before the trouble started.

A copy gets its timestamp for a name once it is whole. When a copy fails, such as on a full disk, the command removes
what it wrote, says why, and exits with an error.
"""

import argparse
import contextlib
import shutil
import sqlite3
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

from bxapi_files import LEGACY_NAME, NEW_NAME, OLD_NAME, has_new_play, read_record

_STAMP = "%Y%m%dT%H%M%SZ"
_PARTIAL = ".partial"
_LEFTOVER_AGE = 3600


def _copies(dest: Path) -> list[Path]:
    """Return the copy directories in `dest`, oldest first."""
    found = []
    for path in dest.iterdir():
        try:
            datetime.strptime(path.name, _STAMP)
        except ValueError:
            continue
        if path.is_dir():
            found.append(path)
    return sorted(found, key=lambda path: path.name)


def _remove_leftovers(dest: Path) -> None:
    """Remove the unfinished copies of runs that were killed. One that changed in the last hour can still be running."""
    for path in dest.glob(f".*{_PARTIAL}"):
        # Another run might have removed or renamed it already.
        with contextlib.suppress(FileNotFoundError):
            changed = max(each.stat().st_mtime for each in [path, *path.iterdir()])
            if time.time() - changed > _LEFTOVER_AGE:
                shutil.rmtree(path, ignore_errors=True)


def _copy_database(source: Path, copy: Path) -> None:
    """Copy one SQLite database with the online backup, readable by its owner alone."""
    with (
        contextlib.closing(sqlite3.connect(f"{source.absolute().as_uri()}?mode=ro", uri=True)) as src,
        contextlib.closing(sqlite3.connect(copy)) as dst,
    ):
        src.backup(dst)
    copy.chmod(0o600)


def _copy_all(sources: list[Path], partial: Path) -> None:
    """Copy each database into `partial`, and name the one that fails."""
    for source in sources:
        try:
            _copy_database(source, partial / source.name)
        except sqlite3.Error as error:
            raise sqlite3.OperationalError(f"{source.name}: {error}") from error


def _is_done_with(old: Path, new: Path) -> bool:
    """Return whether everything in bxapi's old file is in its converted file, so that the old one needs no copy."""
    record = read_record(new)
    try:
        return record is not None and not has_new_play(record, old)
    except sqlite3.Error as error:
        # bxapi runs on the converted file. A copy of a file that SQLite can't read would fail, and keep bxapi down.
        print(f"bxvtt-backup: can't read {old}, so it isn't copied: {error}")
        return True


def _to_copy(databases: list[Path]) -> list[Path]:
    """Resolve the names from both generations of units, copying each database once."""
    found = []
    seen = set()
    for path in databases:
        if path.name not in (LEGACY_NAME, OLD_NAME, NEW_NAME):
            if path.is_file():
                found.append(path)
            continue
        if path.parent in seen:
            continue
        seen.add(path.parent)
        old = path.with_name(OLD_NAME)
        new = path.with_name(NEW_NAME)
        legacy = path.with_name(LEGACY_NAME)
        if new.is_file():
            found.append(new)
        if old.is_file() and (not new.is_file() or not _is_done_with(old, new)):
            found.append(old)
        if legacy.is_file() and (not old.is_file() or not _is_done_with(legacy, old)):
            found.append(legacy)
    return found


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="bxvtt-backup", description=__doc__.splitlines()[0])
    parser.add_argument("--dest", type=Path, required=True, help="directory that holds the copies")
    parser.add_argument("--keep", type=int, default=20, help="how many copies to keep (default 20)")
    parser.add_argument(
        "--keep-days", type=int, default=30, help="days to keep each day's newest copy (default 30)"
    )
    parser.add_argument(
        "--min-interval", type=int, default=600, help="seconds since the newest copy before another (default 600)"
    )
    parser.add_argument("databases", type=Path, nargs="+", help="SQLite database files to copy")
    return parser.parse_args()


def _back_up(args: argparse.Namespace) -> None:
    """Make a new copy unless the newest is recent, and remove the old ones."""
    args.dest.mkdir(mode=0o700, parents=True, exist_ok=True)
    existing = _copies(args.dest)
    if existing:
        newest = datetime.strptime(existing[-1].name, _STAMP).replace(tzinfo=UTC).timestamp()
        if time.time() - newest < args.min_interval:
            print(f"bxvtt-backup: the newest copy, {existing[-1].name}, is recent, so nothing was copied.")
            return

    sources = _to_copy(args.databases)
    if not sources:
        print("bxvtt-backup: no database exists yet, so nothing was copied.")
        return

    _remove_leftovers(args.dest)
    target = args.dest / datetime.now(UTC).strftime(_STAMP)
    partial = args.dest / f".{target.name}{_PARTIAL}"
    try:
        partial.mkdir(mode=0o700)
    except FileExistsError:
        print(f"bxvtt-backup: another run is making {target.name}, so nothing was copied.")
        return
    try:
        _copy_all(sources, partial)
        # The name changes once every database is whole, so a run that fails or is killed leaves nothing that counts.
        try:
            partial.rename(target)
        except OSError:
            if not target.is_dir():
                raise
            # A run that began in the same second finished first.
            shutil.rmtree(partial, ignore_errors=True)
            print(f"bxvtt-backup: another run made {target.name}, so nothing was copied.")
            return
    except BaseException:
        shutil.rmtree(partial, ignore_errors=True)
        raise
    for source in sources:
        print(f"bxvtt-backup: copied {source} to {target / source.name}.")

    copies = _copies(args.dest)
    keep = set(copies[-args.keep :]) if args.keep > 0 else set()
    newest_of_day: dict[str, Path] = {}
    for copy_dir in copies:
        newest_of_day[copy_dir.name[:8]] = copy_dir
    for day in sorted(newest_of_day)[-args.keep_days :] if args.keep_days > 0 else []:
        keep.add(newest_of_day[day])
    for old in copies:
        if old not in keep:
            # Another run might have removed it already.
            shutil.rmtree(old, ignore_errors=True)
            print(f"bxvtt-backup: removed the old copy {old.name}.")


def main() -> int:
    args = _parse_args()
    try:
        _back_up(args)
    except (OSError, sqlite3.Error) as error:
        # The unit doesn't start its container after an error, so the journal has to say why.
        print(
            f"bxvtt-backup: the backup failed, and the container starts only after one succeeds: {error}",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
