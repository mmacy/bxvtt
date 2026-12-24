"""The database files in bxapi's data directory, for bxvtt-bxapi-start and bxvtt-backup.

bxapi 0.25 stores its data in another table layout than 0.24.0, so it has a file of its own. bxvtt-bxapi-start converts
`bxapi.db`, the file of 0.24.0, into that file and leaves `bxapi.db` as it is. It also writes a record of what
`bxapi.db` held then, so that a later start can tell whether somebody went back to 0.24.0 and played on in it.
"""

import contextlib
import hashlib
import json
import os
import sqlite3
from pathlib import Path

OLD_NAME = "bxapi.db"
"""The file that bxapi 0.24.0 writes."""

NEW_NAME = "bxapi-layout-5.db"
"""The file that bxapi 0.25 writes, when nothing sets another name in BXAPI_DATABASE."""

_PLAYED = ("sessions", "saves", "characters", "adventures")
"""The tables of 0.24.0 that hold what people made and played.

The others hold ability rolls and stored answers, which say nothing about play and which bxapi cleans up by itself.
"""


def beside(database: Path, suffix: str) -> Path:
    """Return a file that belongs to a database file, such as its `-wal`."""
    return database.with_name(database.name + suffix)


def record_of(new: Path) -> Path:
    """Return the path of the record that goes with a converted file."""
    return beside(new, ".converted-from.json")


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


def rows_of(old: Path) -> list[str]:
    """Return a hash of each game, save, character, and adventure in a database file of 0.24.0, sorted.

    It reads what a write-ahead log beside the file holds too, so moving the log into the file, which SQLite does by
    itself, changes nothing here. It holds one row in memory at a time, and never writes to the file.

    Raises:
        sqlite3.Error: If SQLite can't read the file.
    """
    rows = set()
    with contextlib.closing(sqlite3.connect(f"{old.absolute().as_uri()}?mode=ro", uri=True)) as database:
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
    return record if isinstance(record, dict) and isinstance(record.get("rows"), list) else None


def has_new_play(record: dict, old: Path) -> bool:
    """Return whether the old file holds something that it didn't hold at the conversion.

    An old file that only lost something, or that is new and empty, has nothing that the converted file lacks.

    Raises:
        sqlite3.Error: If SQLite can't read the old file.
    """
    return record.get("stat") != stat_of(old) and not set(record["rows"]).issuperset(rows_of(old))


def write_record(old: Path, new: Path, rows: list[str]) -> None:
    """Record what the old file holds, under a temporary name first, so that a crash never leaves half a record."""
    temporary = beside(record_of(new), ".tmp")
    with temporary.open("w") as file:
        json.dump({"stat": stat_of(old), "rows": rows}, file)
        file.flush()
        os.fsync(file.fileno())
    temporary.chmod(0o600)
    os.replace(temporary, record_of(new))
