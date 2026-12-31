"""Database names and conversion records for bxvtt-bxapi-start and bxvtt-backup.

Each record lists what bxapi stored in the previous layout at conversion.
Both commands use it to detect play after a rollback.
"""

import contextlib
import hashlib
import json
import os
import sqlite3
from pathlib import Path

LEGACY_NAME = "bxapi.db"
"""The file that bxapi 0.24.0 writes."""

OLD_NAME = "bxapi-layout-5.db"
"""The file that bxapi 0.25.1 writes."""

NEW_NAME = "bxapi-layout-6.db"
"""The default file for bxapi 0.29.0 in the image."""

RECORD_SUFFIX = ".converted-from.json"

_PLAYED = ("sessions", "saves", "characters", "adventures")
"""The tables of 0.24.0 and 0.25.1 that hold what people made and played.

The others hold ability rolls and stored answers, which say nothing about play and which bxapi cleans up by itself.
"""


def beside(database: Path, suffix: str) -> Path:
    """Return a file that belongs to a database file, such as its `-wal`."""
    return database.with_name(database.name + suffix)


def record_of(new: Path) -> Path:
    """Return the path of the record that goes with a converted file."""
    return beside(new, RECORD_SUFFIX)


def stat_of(old: Path) -> dict[str, list[int] | None]:
    """Return the size and the times of the last change of a database file and of its write-ahead log.

    The second time is the one that the file system keeps by itself. A copy can keep the size and the first time of
    another file, but not that one.
    """
    found: dict[str, list[int] | None] = {}
    for name, path in (("file", old), ("log", beside(old, "-wal"))):
        try:
            state = path.stat()
        except FileNotFoundError:
            found[name] = None
            continue
        # SQLite creates an empty log beside a file that it only reads, so an empty log counts as none.
        logged = name == "file" or state.st_size > 0
        found[name] = [state.st_size, state.st_mtime_ns, state.st_ctime_ns] if logged else None
    return found


def read_only(path: Path, *, stopped: bool = False) -> sqlite3.Connection:
    """Open a database for inspection without creating logs beside a stopped, clean database."""
    uri = f"{path.absolute().as_uri()}?mode=ro"
    # SQLite ignores the log in immutable mode. Use it only when there is no log to read.
    if stopped and not beside(path, "-wal").exists() and not beside(path, "-journal").exists():
        uri += "&immutable=1"
    return sqlite3.connect(uri, uri=True)


def rows_of(old: Path, *, stopped: bool = False) -> list[str]:
    """Return a hash of each game, save, character, and adventure in the old file, sorted.

    It reads what a write-ahead log beside the file holds too, so moving the log into the file, which SQLite does by
    itself, changes nothing here. It holds one row in memory at a time, and never writes to the file.

    Raises:
        sqlite3.Error: If SQLite can't read the file.
    """
    rows = set()
    with contextlib.closing(read_only(old, stopped=stopped)) as database:
        existing = {name for (name,) in database.execute("SELECT name FROM sqlite_schema WHERE type = 'table'")}
        for table in _PLAYED:
            if table not in existing:
                continue
            for row in database.execute(f"SELECT * FROM {table}"):
                digest = hashlib.sha256(table.encode())
                for value in row:
                    data = b"" if value is None else str(value).encode()
                    digest.update(b"%d:" % len(data))
                    digest.update(data)
                rows.add(digest.hexdigest()[:32])
    return sorted(rows)


def read_record(new: Path) -> dict | None:
    """Return the record that goes with a converted file, or `None` when there is none that can be read."""
    try:
        record = json.loads(record_of(new).read_text())
    except (OSError, ValueError):
        return None
    if not isinstance(record, dict) or not isinstance(record.get("rows"), list):
        return None
    return record if all(isinstance(row, str) for row in record["rows"]) else None


def has_new_play(record: dict, old: Path, *, stopped: bool = False) -> bool:
    """Return whether the old file holds something that it didn't hold at the conversion.

    An old file that only lost something, or that is new and empty, has nothing that the converted file lacks.

    Raises:
        sqlite3.Error: If SQLite can't read the old file.
    """
    return record.get("stat") != stat_of(old) and not set(record["rows"]).issuperset(rows_of(old, stopped=stopped))


def write_record(old: Path, new: Path) -> None:
    """Replace the record under the start lock only after the whole file reaches disk."""
    rows = rows_of(old)
    target = record_of(new)
    temporary = beside(target, ".tmp")
    temporary.unlink(missing_ok=True)
    try:
        with os.fdopen(os.open(temporary, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as file:
            json.dump({"stat": stat_of(old), "rows": rows}, file)
            file.flush()
            os.fsync(file.fileno())
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)
