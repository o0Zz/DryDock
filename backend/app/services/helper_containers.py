"""Throwaway helper containers: DryDock's hands on volumes, the host and Compose runs.

Volume data and host files live where DryDock cannot see them, so a helper with
the path mounted read-only lists or copies them out. A Compose run that may
recreate DryDock itself runs in a detached copy of DryDock (`start_compose_helper`).
"""

from __future__ import annotations

import contextlib
import io
import logging
import posixpath
import stat
import tarfile
import threading
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import IO, Any

from docker.errors import APIError, ContainerError, DockerException, NotFound
from docker.models.containers import Container as DockerContainer
from docker.types import LogConfig, Mount

from app.schemas.volume import VolumeEntry
from app.services import docker_service
from app.services.docker_service import (
    DockerNotFound,
    DockerUnavailable,
    HostCommandFailed,
    NotAFile,
)

logger = logging.getLogger(__name__)


# --- Volume files ------------------------------------------------------------

# Where helper containers mount the volume they read.
VOLUME_ROOT = "/volume"
_CHUNK_SIZE = 64 * 1024
# find arguments after the folder: one `stat` line per direct child.
_LIST_ARGS = ["-mindepth", "1", "-maxdepth", "1", "-exec", "stat", "-c", "%f %s %Y %n", "{}", "+"]
# Type bits of Go's os.FileMode (dir, symlink, device, pipe, socket, char device,
# irregular), as sent in Docker's archive stat header. A regular file has none.
_GO_MODE_TYPE = (1 << 31) | (1 << 27) | (1 << 26) | (1 << 25) | (1 << 24) | (1 << 21) | (1 << 19)


@dataclass
class VolumeFile:
    name: str
    size: int
    chunks: Iterator[bytes]


class _ChunkReader(io.RawIOBase):
    """File-like view over an iterator of byte chunks, for tarfile's stream mode."""

    def __init__(self, chunks: Iterator[bytes]) -> None:
        self._chunks = chunks
        self._pending = b""

    def readable(self) -> bool:
        return True

    def readinto(self, buffer: Any) -> int:
        while not self._pending:
            try:
                self._pending = next(self._chunks)
            except StopIteration:
                return 0
        size = min(len(buffer), len(self._pending))
        buffer[:size] = self._pending[:size]
        self._pending = self._pending[size:]
        return size


def _first_file(
    raw: Iterator[bytes], path: str
) -> tuple[tarfile.TarFile, tarfile.TarInfo, IO[bytes]]:
    """Open a `get_archive` stream at its first member, which must be a regular file.

    The caller closes the tar: a download streams from it after this returns.
    """
    tar = tarfile.open(fileobj=io.BufferedReader(_ChunkReader(raw)), mode="r|")  # noqa: SIM115
    try:
        member = tar.next()
        source = tar.extractfile(member) if member else None
        if member is None or source is None:
            raise NotAFile(f"{path} is not a regular file")
    except BaseException:
        tar.close()
        raise
    return tar, member, source


def read_container_file(container_id: str, path: str, *, max_bytes: int = 64 * 1024) -> bytes:
    """A small file from inside a container (`docker cp`), running or not."""
    try:
        container = docker_service._client().containers.get(container_id)
        raw, _ = container.get_archive(path, chunk_size=_CHUNK_SIZE)
        tar, member, source = _first_file(raw, path)
        with tar:
            if member.size > max_bytes:
                raise NotAFile(f"{path} is larger than {max_bytes // 1024} kB")
            return source.read()
    except NotFound as exc:
        raise DockerNotFound(f"{path} does not exist in the container") from exc
    except DockerException as exc:
        raise DockerUnavailable(str(exc)) from exc


def _helper_options(volume: str, image: str) -> dict[str, Any]:
    return {
        "image": image,
        "volumes": {volume: {"bind": VOLUME_ROOT, "mode": "ro"}},
        "network_mode": "none",
        "labels": {"drydock.helper": "volume-files"},
    }


def _remove_quietly(container: DockerContainer) -> None:
    with contextlib.suppress(DockerException):
        container.remove(force=True)


def _entry_type(mode: int) -> str:
    if stat.S_ISDIR(mode):
        return "dir"
    if stat.S_ISREG(mode):
        return "file"
    if stat.S_ISLNK(mode):
        return "link"
    return "other"


def _parse_entries(output: bytes) -> list[VolumeEntry]:
    """Parse `stat -c '%f %s %Y %n'` lines. The name comes last, so spaces in it are fine."""
    entries: list[VolumeEntry] = []
    for line in output.decode("utf-8", errors="replace").splitlines():
        parts = line.split(" ", 3)
        if len(parts) != 4:
            continue  # the tail of a file name that holds a newline
        raw_mode, size, mtime, path = parts
        try:
            entries.append(
                VolumeEntry(
                    name=posixpath.basename(path),
                    type=_entry_type(int(raw_mode, 16)),
                    size=int(size),
                    modified_at=datetime.fromtimestamp(int(mtime), tz=UTC),
                )
            )
        except ValueError:
            continue
    return entries


def list_volume_dir(name: str, path: str, *, image: str) -> list[VolumeEntry]:
    """Entries of the folder `path` (absolute, normalised) in a volume, unsorted."""
    docker_service._get_volume(name)
    # The trailing slash makes find fail on a file, not only on a missing path.
    target = (VOLUME_ROOT + path).rstrip("/") + "/"
    try:
        output = docker_service._client().containers.run(
            entrypoint=["find"],
            command=[target, *_LIST_ARGS],
            remove=True,
            # run() only returns the output for log drivers it can read back.
            log_config=LogConfig(type=LogConfig.types.JSON),
            **_helper_options(name, image),
        )
    except ContainerError as exc:
        raise DockerNotFound(f"no folder {path} in volume {name}") from exc
    except DockerException as exc:
        raise DockerUnavailable(str(exc)) from exc
    return _parse_entries(output or b"")


def open_volume_file(name: str, path: str, *, image: str) -> VolumeFile:
    """Open a regular file in a volume for streaming.

    The helper container is only created, never started: Docker mounts its
    volumes for the copy. It is removed once the stream ends.
    """
    docker_service._get_volume(name)
    with docker_service._docker_errors():
        container = docker_service._client().containers.create(**_helper_options(name, image))
    try:
        raw, file_stat = container.get_archive(VOLUME_ROOT + path, chunk_size=_CHUNK_SIZE)
        if file_stat.get("mode", 0) & _GO_MODE_TYPE:
            raise NotAFile(f"{path} is not a regular file")
        # Closed by chunks() below, once the response has streamed the file.
        tar, _, source = _first_file(raw, path)
    except NotFound as exc:
        _remove_quietly(container)
        raise DockerNotFound(f"no file {path} in volume {name}") from exc
    except DockerException as exc:
        _remove_quietly(container)
        raise DockerUnavailable(str(exc)) from exc
    except BaseException:
        _remove_quietly(container)
        raise

    def chunks() -> Iterator[bytes]:
        try:
            while block := source.read(_CHUNK_SIZE):
                yield block
        finally:
            tar.close()
            _remove_quietly(container)

    return VolumeFile(
        name=posixpath.basename(path), size=int(file_stat.get("size", 0)), chunks=chunks()
    )


# --- Host helpers ------------------------------------------------------------

# Where host helper containers mount the host path they read.
HOST_ROOT = "/host"
# A host file is read into memory; the fail2ban database is a few MB.
_MAX_HOST_FILE = 64 * 1024 * 1024


def _host_helper_options(source: str, image: str, purpose: str) -> dict[str, Any]:
    return {
        "image": image,
        # A Mount, unlike a `volumes` bind, fails on a missing source instead of
        # creating an empty folder on the host.
        "mounts": [Mount(target=HOST_ROOT, source=source, type="bind", read_only=True)],
        "network_mode": "none",
        "labels": {"drydock.helper": purpose},
    }


COMPOSE_HELPER = "compose"


def start_compose_helper(
    script: str,
    *,
    job_id: str,
    parent_id: str,
    mounts: list[Mount],
    working_dir: str,
    environment: dict[str, str],
) -> str:
    """Start `sh -c script` in a detached copy of container `parent_id`; returns its ID.

    The copy has the parent's image, mounts (Docker socket, repo, data) and
    user, and lives on its own. A Compose run that recreates the parent (DryDock
    updating itself) stops the parent halfway, so it cannot run inside it. The
    `drydock.job` label lets a restarted DryDock find the helper again.
    """
    attrs = docker_service._get_container(parent_id).attrs or {}
    image = docker_service.container_image(parent_id)
    if image is None:
        raise DockerNotFound(f"no local image to copy container {parent_id} with")
    with docker_service._docker_errors():
        # create + start, not run: run pulls an image it cannot find, and an
        # image ID is not something a registry has.
        helper = docker_service._client().containers.create(
            image=image,
            entrypoint=["sh", "-c"],
            command=[script],
            volumes_from=[parent_id],
            mounts=mounts,
            working_dir=working_dir,
            environment=environment,
            user=(attrs.get("Config") or {}).get("User") or "",
            group_add=(attrs.get("HostConfig") or {}).get("GroupAdd") or None,
            labels={"drydock.helper": COMPOSE_HELPER, "drydock.job": job_id},
            log_config=LogConfig(type=LogConfig.types.JSON),
        )
        helper.start()
    return helper.id or ""


def follow_helper(
    helper_id: str,
    on_output: Callable[[str], None],
    *,
    timeout: float,
    stop: threading.Event,
) -> int | None:
    """Wait for a helper to exit, passing its output on as it grows; returns its exit code.

    Returns None as soon as `stop` is set, leaving the helper running. Past
    `timeout` seconds it kills the helper and raises TimeoutError.
    """
    container = docker_service._get_container(helper_id)
    deadline = time.monotonic() + timeout
    shown: str | None = None
    while True:
        try:
            container.reload()
            output = container.logs().decode("utf-8", errors="replace")
        except NotFound as exc:
            raise DockerNotFound(f"container {helper_id} not found") from exc
        except DockerException as exc:
            raise DockerUnavailable(str(exc)) from exc
        if output != shown:
            on_output(output)
            shown = output
        if container.status in ("exited", "dead"):
            return (container.attrs.get("State") or {}).get("ExitCode", 1)
        if time.monotonic() > deadline:
            with contextlib.suppress(DockerException):
                container.kill()
            raise TimeoutError(f"helper {helper_id} still running after {timeout:.0f}s")
        if stop.wait(2):
            return None


def compose_helpers() -> dict[str, str]:
    """Compose helpers in any state, as job ID -> container ID."""
    with docker_service._docker_errors():
        helpers = docker_service._client().containers.list(
            all=True, filters={"label": f"drydock.helper={COMPOSE_HELPER}"}
        )
    return {
        helper.labels["drydock.job"]: helper.id or ""
        for helper in helpers
        if helper.labels.get("drydock.job")
    }


def remove_helper(helper_id: str) -> None:
    """Remove a helper container, running or not. Best effort: it is only clutter."""
    try:
        docker_service._client().containers.get(helper_id).remove(force=True)
    except NotFound:
        pass
    except (DockerException, DockerUnavailable) as exc:
        logger.warning("Could not remove helper container %s: %s", helper_id, exc)


def _missing_source(exc: APIError) -> bool:
    return "bind source path does not exist" in str(exc)


def run_on_host(
    script: str,
    *,
    image: str,
    writable: tuple[str, ...] = (),
    environment: dict[str, str] | None = None,
    host_network: bool = False,
) -> str:
    """Output of `sh -c script` chrooted into the host's root, mounted read-only.

    The host's own binaries run (its apt, its shell), so the output is what the
    host itself would print, whatever DryDock's image is. `writable` host folders
    are mounted read-write on top, so a script can only write there.
    `host_network` runs it in the host's network namespace with NET_ADMIN, for
    the host's firewall (nftables); otherwise it has no network at all.
    """
    options = _host_helper_options("/", image, "host-command")
    options["mounts"] += [
        Mount(target=posixpath.join(HOST_ROOT, path.lstrip("/")), source=path, type="bind")
        for path in writable
    ]
    if host_network:
        options["network_mode"] = "host"
        options["cap_add"] = ["NET_ADMIN"]
    try:
        output = docker_service._client().containers.run(
            entrypoint=["chroot"],
            command=[HOST_ROOT, "sh", "-c", script],
            remove=True,
            environment=environment,
            log_config=LogConfig(type=LogConfig.types.JSON),
            **options,
        )
    except ContainerError as exc:
        raise HostCommandFailed(str(exc)) from exc
    except DockerException as exc:
        raise DockerUnavailable(str(exc)) from exc
    return (output or b"").decode("utf-8", errors="replace")


def read_host_file(path: str, *, image: str) -> bytes:
    """Content of a regular file on the host, copied out of a helper container.

    Like volume downloads, the helper is only created, never started.
    """
    folder, name = posixpath.split(path)
    try:
        container = docker_service._client().containers.create(
            **_host_helper_options(folder, image, "host-file")
        )
    except APIError as exc:
        if _missing_source(exc):
            raise DockerNotFound(f"{folder} does not exist on the host") from exc
        raise DockerUnavailable(str(exc)) from exc
    except DockerException as exc:
        raise DockerUnavailable(str(exc)) from exc
    try:
        raw, _ = container.get_archive(posixpath.join(HOST_ROOT, name), chunk_size=_CHUNK_SIZE)
        tar, member, source = _first_file(raw, path)
        with tar:
            if member.size > _MAX_HOST_FILE:
                raise NotAFile(f"{path} is larger than {_MAX_HOST_FILE // 1024**2} MB")
            return source.read()
    except NotFound as exc:
        raise DockerNotFound(f"{path} does not exist on the host") from exc
    except DockerException as exc:
        raise DockerUnavailable(str(exc)) from exc
    finally:
        _remove_quietly(container)
