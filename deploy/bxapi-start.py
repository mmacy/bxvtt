#!/usr/bin/env python3
"""Start bxapi on layout 6, converting layout 5 when necessary.

After a rollback, preserve the earlier conversion and convert again if
someone played on bxapi 0.25.1. Only bxapi 0.25.1 can convert bxapi.db.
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
    LEGACY_NAME,
    NEW_NAME,
    OLD_NAME,
    RECORD_SUFFIX,
    beside,
    has_new_play,
    read_record,
    record_of,
    write_record,
)


def say(line: str) -> None:
    print(f"bxvtt-bxapi-start: {line}", flush=True)


def set_aside(new: Path) -> None:
    """Keep the database, its SQLite files and its conversion record under a common name."""
    suffixes = ("-wal", "-shm", "-journal", "", RECORD_SUFFIX)
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    kept = new.with_name(f"{new.stem}-until-{stamp}{new.suffix}")
    # A clock that was set back can give a name that is taken, and a rename would replace that file.
    count = 1
    while any(os.path.lexists(beside(kept, suffix)) for suffix in suffixes):
        count += 1
        kept = new.with_name(f"{new.stem}-until-{stamp}-{count}{new.suffix}")
    for suffix in suffixes:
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
    # bxapi initializes an empty SQLite file. Never let that hide a game in the old file.
    with contextlib.closing(sqlite3.connect(f"{new.absolute().as_uri()}?mode=ro", uri=True)) as database:
        layout = database.execute("PRAGMA user_version").fetchone()[0]
        if layout != 6:
            raise sqlite3.DatabaseError(f"{new} has layout {layout}. Move it aside before converting {old}.")
    record = read_record(new)
    if record is None:
        say(f"no conversion record for {new.name}. Keeping {new.name}.")
        try:
            write_record(old, new)
        except (OSError, sqlite3.Error) as error:
            say(f"can't write {record_of(new).name}: {error}")
        return True
    try:
        return not has_new_play(record, old)
    except sqlite3.Error as error:
        say(f"can't read {old.name}, so {new.name} stays in use: {error}")
        return True


def prepare(old: Path, new: Path) -> int:
    """Convert layout 5 if needed. Refuse to start an empty database beside an older game."""
    with alone(new.parent):
        legacy = new.with_name(LEGACY_NAME)
        target = new.with_name(NEW_NAME) if new == legacy else new
        if not old.exists() and not target.exists() and legacy.exists():
            say(
                f"only {legacy} exists. Run bxvtt 0.28.0 once with bxapi 0.25.1 "
                f"to create {old.name}, then retry the update."
            )
            return 1
        if new in (old, legacy):
            say(f"set BXAPI_DATABASE to {new.with_name(NEW_NAME)} and restart the container.")
            return 1
        if not old.exists():
            if not new.exists():
                set_aside(new)
            return 0
        if new.exists() and is_current(old, new):
            return 0
        set_aside(new)
        say(f"converting {old} to {new}. This can take a minute or more.")
        write_record(old, new)
        return subprocess.run(["bxapi", "convert-database", str(old), str(new)], check=False).returncode


def main() -> int:
    new = Path(os.environ.setdefault("BXAPI_DATABASE", f"/data/{NEW_NAME}"))
    old = new.with_name(OLD_NAME)
    try:
        status = prepare(old, new)
    except (OSError, sqlite3.Error) as error:
        say(f"{error}")
        status = 1
    if status != 0:
        if old.exists() and new.name not in (OLD_NAME, LEGACY_NAME):
            say(
                f"the conversion failed, so bxapi doesn't start. {old} is unchanged. "
                "Fix the error above and restart the container, or return to bxvtt 0.28.0 with bxapi 0.25.1."
            )
        return status if status > 0 else 1
    # bxapi replaces this process, so it receives the signals that stop the container.
    os.execvp("bxapi", ["bxapi"])


if __name__ == "__main__":
    sys.exit(main())
