"""Read-only access to the files in a named volume.

Volume data lives under the Docker root on the host, which DryDock cannot see.
So each request uses a throwaway helper container with the volume mounted
read-only and no network: `find` + `stat` lists a folder, and a copy out of the
container (`docker cp`) streams a file. The helper uses DryDock's own image, so
nothing is pulled (`host_path_service.helper_image`). Outside a container (dev)
it falls back to `settings.helper_image`, pulled on first use.
"""

from __future__ import annotations

import posixpath

from app.schemas.volume import VolumeListing
from app.services import helper_containers, host_path_service

# Plenty for a browser; a bigger folder is cut and flagged as truncated.
MAX_ENTRIES = 2000


def normalize(path: str) -> str:
    """Absolute, clean path inside the volume. `..` cannot climb above its root."""
    return posixpath.normpath("/" + path.strip("/"))


def list_dir(volume: str, path: str) -> VolumeListing:
    path = normalize(path)
    entries = helper_containers.list_volume_dir(
        volume, path, image=host_path_service.helper_image()
    )
    entries.sort(key=lambda entry: (entry.type != "dir", entry.name.lower()))
    return VolumeListing(
        path=path, entries=entries[:MAX_ENTRIES], truncated=len(entries) > MAX_ENTRIES
    )


def open_file(volume: str, path: str) -> helper_containers.VolumeFile:
    return helper_containers.open_volume_file(
        volume, normalize(path), image=host_path_service.helper_image()
    )
