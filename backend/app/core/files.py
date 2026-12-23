"""Small file helpers shared by the services."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path


def write_atomic(path: Path, text: str, *, private: bool = False) -> None:
    """Write `text` to a temp file next to `path`, then rename it over `path`.

    A reader never sees a half-written file. `private` makes it owner-only
    (mode 600) before it takes the real name, for files that hold secrets.
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".tmp")
    temp.write_text(text, encoding="utf-8")
    if private:
        temp.chmod(0o600)
    temp.replace(path)


def backup_stamp() -> str:
    """UTC time for a backup's name; it sorts in time order."""
    return datetime.now(tz=UTC).strftime("%Y%m%dT%H%M%SZ")
