#!/usr/bin/env python3
"""Start bxapi on layout 6, converting layout 5 when necessary.

After a rollback, preserve the earlier conversion and convert again if
someone played on bxapi 0.25.1. Only bxapi 0.25.1 can convert layout 4.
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
    read_only,
    read_record,
    record_of,
    write_record,
)


def say(line: str) -> None:
    print(f"bxvtt-bxapi-start: {line}", flush=True)


def set_aside(new: Path) -> None:
    """Keep the database, its SQLite files and its conversion record under a common name."""
    suffixes = ("-wal", "-shm", "-journal", "", RECORD_SUFFIX)
    if new.exists():
        # A stop between renames must leave the last play in the database itself.
        with contextlib.closing(sqlite3.connect(new)) as database:
            busy, _, _ = database.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()
            if busy:
                raise sqlite3.OperationalError(f"Stop every process that uses {new} before you update.")
    else:
        # A failed conversion can leave a record without a database.
        record_of(new).unlink(missing_ok=True)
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


def check_layout(path: Path, old: Path) -> bool:
    """Check the live file before suggesting a change to BXAPI_DATABASE."""
    with contextlib.closing(read_only(path, stopped=True)) as database:
        layout = database.execute("PRAGMA user_version").fetchone()[0]
    if layout == 5:
        say(
            f"{path} has layout 5. Stop both containers. Copy the database and its SQLite logs "
            f"to an empty data directory. Name the copy {OLD_NAME} and rename its logs to match. "
            f"Mount that directory at /data and set BXAPI_DATABASE=/data/{NEW_NAME}."
        )
        return False
    if layout == 4:
        say(
            f"{path} has layout 4. Name the database {LEGACY_NAME} and rename its logs to match. "
            f"Run bxvtt 0.28.0 once with bxapi 0.25.1 and BXAPI_DATABASE={old}."
        )
        return False
    # An interrupted first start can leave an empty file. Let bxapi initialize it unless an older game exists.
    if layout == 0 and not old.exists() and not path.with_name(LEGACY_NAME).exists():
        return True
    if layout != 6:
        raise sqlite3.DatabaseError(f"{path} has layout {layout}. Check the database path before restarting.")
    if path.name == LEGACY_NAME:
        say(
            f"{path} has layout 6. Copy the database and its logs to an empty data directory. "
            f"Name the copy {NEW_NAME} and rename its logs to match."
        )
        return False
    return True


def check_paths(old: Path, new: Path) -> bool:
    """Stop if the host needs to rename a file or convert play on bxapi 0.24.0."""
    legacy = new.with_name(LEGACY_NAME)
    if new == old or (new == legacy and not new.exists()):
        say(f"set BXAPI_DATABASE to {new.with_name(NEW_NAME)} and restart the container.")
        return False
    if new.exists() and not check_layout(new, old):
        return False
    if not legacy.exists():
        return True
    if not old.exists() and not new.exists():
        return check_layout(legacy, old)

    record = read_record(old) if old.exists() else None
    if record is None:
        say(f"no readable conversion record for {old.name}. Check {legacy.name} for later play.")
        return True
    try:
        if not has_new_play(record, legacy, stopped=True):
            return True
    except sqlite3.Error as error:
        say(f"can't check {legacy.name} for later play: {error}")
        return True
    say(
        f"{legacy.name} has new game data since conversion. "
        f"Run bxvtt 0.28.0 once with bxapi 0.25.1 and BXAPI_DATABASE={old}, then retry the update."
    )
    return False


def is_current(old: Path, new: Path) -> bool:
    """Return whether the converted file still goes with the old file."""
    record = read_record(new)
    if record is None:
        say(f"no readable conversion record for {new.name}. Keeping {new.name}. Check {old.name} for later play.")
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
        if not check_paths(old, new):
            return 1
        if not old.exists():
            if not new.exists():
                set_aside(new)
            return 0
        if new.exists() and is_current(old, new):
            return 0
        set_aside(new)
        # A timeout can leave a partial database and its journal.
        for leftover in new.parent.glob(".bxapi-convert-*.tmp*"):
            if leftover.name.endswith((".tmp", ".tmp-journal", ".tmp-wal", ".tmp-shm")):
                leftover.unlink(missing_ok=True)
        say(f"converting {old} to {new}.")
        write_record(old, new)
        result = subprocess.run(["bxapi", "convert-database", str(old), str(new)], check=False)
        if result.returncode:
            conversion_failed(old)
        return result.returncode


def conversion_failed(old: Path) -> None:
    say(
        f"the conversion failed, so bxapi doesn't start. {old} is unchanged. "
        "Fix the error above and restart the container, or return to bxvtt 0.28.0 with bxapi 0.25.1."
    )


def main() -> int:
    new = Path(os.environ.setdefault("BXAPI_DATABASE", f"/data/{NEW_NAME}"))
    old = new.with_name(OLD_NAME)
    try:
        status = prepare(old, new)
    except (OSError, sqlite3.Error) as error:
        say(f"{error}")
        if old.exists():
            say("bxapi can't start. Fix the error above and restart the container.")
        return 1
    if status != 0:
        return status if status > 0 else 1
    # bxapi replaces this process, so it receives the signals that stop the container.
    os.execvp("bxapi", ["bxapi"])


if __name__ == "__main__":
    sys.exit(main())
