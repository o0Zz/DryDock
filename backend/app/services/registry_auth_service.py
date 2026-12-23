"""Registry credentials, kept in a Docker client config that DryDock owns.

The file is a standard `config.json` (`auths` with base64 `user:password`) at
`<data>/docker/config.json`. That one file serves every consumer:

- `docker compose` (pulls) and `trivy` (remote image fallback) read it through
  `DOCKER_CONFIG`, see `subprocess_env()`;
- the digest check passes them to the daemon as `auth_config`;
- the tag check in registry_service logs in to the token endpoint with it.

Credential helpers (`credsStore`) are not supported: the values must be inline.
"""

from __future__ import annotations

import base64
import json
import logging
import os
from pathlib import Path
from typing import Any

from app.core import files
from app.core.config import settings
from app.services import docker_service
from app.services.registry_service import DOCKER_HUB

logger = logging.getLogger(__name__)

# The key `docker login` writes for Docker Hub.
DOCKER_HUB_KEY = "https://index.docker.io/v1/"
_HUB_ALIASES = {DOCKER_HUB, "docker.io", "index.docker.io", DOCKER_HUB_KEY}


def _config_dir() -> Path:
    return settings.data_path / "docker"


def _config_path() -> Path:
    return _config_dir() / "config.json"


def normalize(registry: str) -> str:
    """Normalise a registry name to its `auths` key: Docker Hub's URL, else the host."""
    registry = registry.strip().lower()
    for prefix in ("https://", "http://"):
        registry = registry.removeprefix(prefix)
    registry = registry.rstrip("/")
    if registry in _HUB_ALIASES or registry.startswith("index.docker.io/"):
        return DOCKER_HUB_KEY
    return registry


def _load() -> dict[str, Any]:
    try:
        data = json.loads(_config_path().read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as exc:
        logger.warning("Cannot read %s: %s", _config_path(), exc)
        return {}
    return data if isinstance(data, dict) else {}


def _save(data: dict[str, Any]) -> None:
    # Owner-only, like `docker login` leaves it: the file holds passwords.
    files.write_atomic(_config_path(), json.dumps(data, indent=2), private=True)


def _decode(entry: dict[str, Any]) -> tuple[str, str] | None:
    if entry.get("username") and entry.get("password"):
        return entry["username"], entry["password"]
    try:
        username, _, password = base64.b64decode(entry.get("auth") or "").decode().partition(":")
    except ValueError:
        return None
    return (username, password) if username and password else None


def list_registries() -> list[tuple[str, str]]:
    """(registry key, username) for every registry with stored credentials."""
    auths = _load().get("auths") or {}
    entries = ((key, _decode(entry)) for key, entry in auths.items() if isinstance(entry, dict))
    return sorted((key, auth[0]) for key, auth in entries if auth)


def credentials(registry: str) -> tuple[str, str] | None:
    """(username, password) for a registry, or None to stay anonymous."""
    entry = (_load().get("auths") or {}).get(normalize(registry))
    return _decode(entry) if isinstance(entry, dict) else None


def set_credentials(registry: str, username: str, password: str) -> str:
    """Store credentials, replacing any for the same registry. Returns the key used."""
    key = normalize(registry)
    data = _load()
    token = base64.b64encode(f"{username}:{password}".encode()).decode()
    data.setdefault("auths", {})[key] = {"auth": token}
    _save(data)
    logger.info("Stored registry credentials for %s (%s)", key, username)
    return key


def remove_credentials(registry: str) -> bool:
    data = _load()
    removed = (data.get("auths") or {}).pop(normalize(registry), None) is not None
    if removed:
        _save(data)
        logger.info("Removed registry credentials for %s", normalize(registry))
    return removed


def update_login(registry: str, new_registry: str, username: str, password: str) -> str | None:
    """Check a changed login with the registry, then store it; an empty password keeps the
    stored one.

    A new registry moves the login. Returns the new key, or None when `registry` has no login.
    """
    current = credentials(registry)
    if current is None:
        return None
    new_key = normalize(new_registry)
    password = password or current[1]
    docker_service.registry_login(new_key, username, password)
    if new_key != normalize(registry):
        remove_credentials(registry)
    set_credentials(new_key, username, password)
    return new_key


def subprocess_env() -> dict[str, str] | None:
    """Environment for `docker` and `trivy` subprocesses: points them at this config.

    None (inherit) until credentials exist, so a fresh install behaves exactly
    like the plain CLI. Compose finds its plugin in the system plugin folder,
    which does not depend on DOCKER_CONFIG.
    """
    if not _config_path().is_file():
        return None
    return {**os.environ, "DOCKER_CONFIG": str(_config_dir())}
