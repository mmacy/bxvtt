#!/usr/bin/env python3
"""Start bxapi, after converting the database of bxapi 0.24.0 when there is one.

The bxvtt-bxapi image runs this command. BXAPI_DATABASE names the database file, and the file of bxapi 0.24.0 is
`bxapi.db` in the same directory.

1. With no `bxapi.db`, such as on a new server, it starts bxapi.
2. With a `bxapi.db` and no converted file, it runs `bxapi convert-database` and then starts bxapi. When the conversion
   fails, it exits without starting bxapi, because bxapi would start with an empty file.
3. With both, it starts bxapi with the converted file. When `bxapi.db` has changed since its conversion, somebody
   returned to bxapi 0.24.0 and played on there. It then gives the converted file another name and converts again.

It never changes or deletes `bxapi.db`, and never deletes a converted file.
"""

import contextlib
import os
import sqlite3
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path

from bxapi_files import NEW_NAME, OLD_NAME, beside, digest_of, matches, read_record, stat_of, write_record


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
    for suffix in ("-wal", "-shm", ""):
        with contextlib.suppress(FileNotFoundError):
            beside(new, suffix).rename(beside(kept, suffix))
    if kept.exists():
        say(f"{OLD_NAME} has changed since its conversion, so {new.name} is now {kept.name}. Nothing was deleted.")


def is_current(old: Path, new: Path) -> bool:
    """Return whether the converted file still goes with the old file."""
    record = read_record(new)
    if record is None:
        say(f"no record says when {new.name} was converted, so it stays in use.")
        write_record(old, new, digest_of(old))
        return True
    if not matches(record, old):
        return False
    if record["stat"] != stat_of(old):
        # The next start then has no contents to compare.
        write_record(old, new, record["sha256"])
    return True


def convert(old: Path, new: Path) -> int:
    """Convert the old file, and return the exit status of the conversion."""
    # A conversion that was killed leaves its unfinished file, which can be as large as the database.
    for leftover in new.parent.glob(".bxapi-convert-*.tmp*"):
        leftover.unlink(missing_ok=True)
    say(f"converting {old} to {new}. This can take a minute or more.")
    # The record comes first. Until the conversion is complete no file has the new name, so a crash can't leave a
    # converted file without its record.
    write_record(old, new, digest_of(old))
    return subprocess.run(["bxapi", "convert-database", str(old), str(new)], check=False).returncode


def main() -> int:
    new = Path(os.environ.setdefault("BXAPI_DATABASE", f"/data/{NEW_NAME}"))
    old = new.with_name(OLD_NAME)
    if new != old and old.exists() and not (new.exists() and is_current(old, new)):
        set_aside(new)
        status = convert(old, new)
        if status != 0:
            say(f"the conversion failed, so bxapi doesn't start. {old} is unchanged.")
            return status if status > 0 else 1
    # bxapi replaces this process, so it receives the signals that stop the container.
    os.execvp("bxapi", ["bxapi"])


if __name__ == "__main__":
    sys.exit(main())
