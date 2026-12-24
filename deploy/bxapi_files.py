"""The database files in bxapi's data directory, for bxvtt-bxapi-start and bxvtt-backup.

bxapi 0.25 stores its data in another table layout than 0.24.0, so it has a file of its own. bxvtt-bxapi-start converts
`bxapi.db`, the file of 0.24.0, into that file and leaves `bxapi.db` as it is. It also writes a record of what
`bxapi.db` was then, so that a later start can tell whether somebody went back to 0.24.0 and played on in it.
"""

import hashlib
import json
import os
from pathlib import Path

OLD_NAME = "bxapi.db"
"""The file that bxapi 0.24.0 writes."""

NEW_NAME = "bxapi-layout-5.db"
"""The file that bxapi 0.25 writes, when nothing sets another name in BXAPI_DATABASE."""


def beside(database: Path, suffix: str) -> Path:
    """Return a file that belongs to a database file, such as its `-wal`."""
    return database.with_name(database.name + suffix)


def record_of(new: Path) -> Path:
    """Return the path of the record that goes with a converted file."""
    return beside(new, ".converted-from.json")


def stat_of(old: Path) -> dict[str, list[int] | None]:
    """Return the size and the time of the last change of a database file and of its write-ahead log.

    SQLite creates an empty log beside a file that it only reads, so an empty log counts as none.
    """
    found: dict[str, list[int] | None] = {}
    for name, path in (("file", old), ("log", beside(old, "-wal"))):
        try:
            state = path.stat()
        except FileNotFoundError:
            found[name] = None
            continue
        found[name] = [state.st_size, state.st_mtime_ns] if name == "file" or state.st_size > 0 else None
    return found


def digest_of(old: Path) -> str:
    """Return a hash of the contents of a database file and of its write-ahead log."""
    digest = hashlib.sha256()
    for path in (old, beside(old, "-wal")):
        try:
            with path.open("rb") as file:
                while block := file.read(1 << 20):
                    digest.update(block)
        except FileNotFoundError:
            pass
    return digest.hexdigest()


def read_record(new: Path) -> dict | None:
    """Return the record that goes with a converted file, or `None` when there is none that can be read."""
    try:
        record = json.loads(record_of(new).read_text())
    except (FileNotFoundError, ValueError):
        return None
    return record if isinstance(record, dict) else None


def matches(record: dict, old: Path) -> bool:
    """Return whether the old file still is what the record says.

    A copy of the whole directory gives the file another time, so with another time the contents decide.
    """
    return record.get("stat") == stat_of(old) or record.get("sha256") == digest_of(old)


def write_record(old: Path, new: Path, digest: str) -> None:
    """Record what the old file is, under a temporary name first, so that a crash never leaves half a record."""
    temporary = beside(record_of(new), ".tmp")
    temporary.write_text(json.dumps({"stat": stat_of(old), "sha256": digest}) + "\n")
    temporary.chmod(0o600)
    os.replace(temporary, record_of(new))
