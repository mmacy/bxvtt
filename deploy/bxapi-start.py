#!/usr/bin/env python3
"""Start bxapi, after converting the database of bxapi 0.24.0 when there is one.

The bxvtt-bxapi image runs this command. BXAPI_DATABASE names the database file, and the file of bxapi 0.24.0 is
`bxapi.db` in the same directory.

1. With no `bxapi.db`, such as on a new server, it starts bxapi.
2. With a `bxapi.db` and no converted file, it runs `bxapi convert-database` and then starts bxapi. When the conversion
   fails, it exits without starting bxapi, because bxapi would start with an empty file.
3. With both, it starts bxapi with the converted file. When `bxapi.db` holds a game, a save, a character, or an
   adventure that it didn't hold at its conversion, somebody returned to bxapi 0.24.0 and played on there. It then
   gives the converted file another name and converts again.

It never changes or deletes `bxapi.db`, and never deletes or replaces a converted file.
"""

import contextlib
import fcntl
import os
import sqlite3
import subprocess
import sys
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path

from bxapi_files import (
    NEW_NAME,
    OLD_NAME,
    beside,
    has_new_play,
    read_record,
    record_of,
    rows_of,
    stat_of,
    write_record,
)


def say(line: str) -> None:
    print(f"bxvtt-bxapi-start: {line}", flush=True)


def set_aside(new: Path) -> None:
    """Rename a converted file and what belongs to it. Does nothing when none of them exists.

    The database file goes last, so a crash in between leaves a file that the next start still finds and sets aside.
    """
    if new.exists():
        # Moves what the write-ahead log holds into the file. The log goes along below when SQLite can't do that.
        with contextlib.suppress(sqlite3.Error), contextlib.closing(sqlite3.connect(new)) as database:
            database.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    kept = new.with_name(f"{new.stem}-until-{stamp}{new.suffix}")
    # A clock that was set back can give a name that is taken, and a rename would replace that file.
    count = 1
    while any(beside(kept, suffix).exists() for suffix in ("", "-wal", "-shm")):
        count += 1
        kept = new.with_name(f"{new.stem}-until-{stamp}-{count}{new.suffix}")
    for suffix in ("-wal", "-shm", ""):
        with contextlib.suppress(FileNotFoundError):
            beside(new, suffix).rename(beside(kept, suffix))
    if kept.exists():
        say(f"somebody played on in {OLD_NAME} since its conversion, so {new.name} is now {kept.name}.")


@contextlib.contextmanager
def alone(directory: Path) -> Iterator[None]:
    """Wait for any other start on the same directory, so that no two of them rename and convert at once."""
    lock = os.open(directory, os.O_RDONLY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield
    finally:
        os.close(lock)


def is_current(old: Path, new: Path) -> bool:
    """Return whether the converted file still goes with the old file."""
    record = read_record(new)
    try:
        if record is not None and has_new_play(record, old):
            return False
    except sqlite3.Error as error:
        say(f"can't read {old.name}, so {new.name} stays in use: {error}")
        return True
    if record is None:
        say(f"no record says when {new.name} was converted, so it stays in use.")
    elif record.get("stat") != stat_of(old):
        say(f"{old.name} changed since its conversion but holds nothing new, so {new.name} stays in use.")
    # The next start then has no contents to compare. bxapi can start without that, such as with a full disk.
    if record is None or record.get("stat") != stat_of(old):
        try:
            write_record(old, new, rows_of(old) if record is None else record["rows"])
        except (OSError, sqlite3.Error) as error:
            say(f"can't write {record_of(new).name}: {error}")
    return True


def convert(old: Path, new: Path) -> int:
    """Convert the old file, and return the exit status of the conversion."""
    # A conversion that was killed leaves its unfinished file, which can be as large as the database.
    for leftover in new.parent.glob(".bxapi-convert-*.tmp*"):
        leftover.unlink(missing_ok=True)
    say(f"converting {old} to {new}. This can take a minute or more.")
    # The record comes first. Until the conversion is complete no file has the new name, so a crash can't leave a
    # converted file without its record.
    write_record(old, new, rows_of(old))
    return subprocess.run(["bxapi", "convert-database", str(old), str(new)], check=False).returncode


def prepare(old: Path, new: Path) -> int:
    """Make sure that the new file holds what the old one does, and return 0, or the exit status of a failure."""
    if not old.exists():
        return 0
    with alone(new.parent):
        if new.exists() and is_current(old, new):
            return 0
        set_aside(new)
        return convert(old, new)


def main() -> int:
    new = Path(os.environ.setdefault("BXAPI_DATABASE", f"/data/{NEW_NAME}"))
    old = new.with_name(OLD_NAME)
    if new != old:
        try:
            status = prepare(old, new)
        except (OSError, sqlite3.Error) as error:
            say(f"{error}")
            status = 1
        if status != 0:
            say(f"the conversion failed, so bxapi doesn't start. {old} is unchanged.")
            return status if status > 0 else 1
    # bxapi replaces this process, so it receives the signals that stop the container.
    os.execvp("bxapi", ["bxapi"])


if __name__ == "__main__":
    sys.exit(main())
