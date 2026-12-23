"""Git logins, one per host, for private git repos over https.

Three consumers:

- the update check of a service built from git reads the repo's refs with it
  (git_service);
- a build from a git URL gets it as a BuildKit secret, `GIT_AUTH_HEADER.<host>`
  (compose_service adds the secret to the Compose command);
- commit, push and pull of the repo folder (repo_git_service).

The logins live in `<data>/git/credentials`, in the format of git's own
credential store (`https://user:token@host`, one per line, mode 600). Each
host also gets a file with its `Authorization` header value, because a Compose
build secret reads its value from a file.
"""

from __future__ import annotations

import base64
import logging
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit

from app.core import files
from app.core.config import settings

logger = logging.getLogger(__name__)


class LoginCheckFailed(Exception):
    """Raised when a repo refuses a login, or cannot be reached to check it."""


def _dir() -> Path:
    return settings.data_path / "git"


def _store_path() -> Path:
    return _dir() / "credentials"


def header_path(host: str) -> Path:
    """File holding the `Authorization` header value for a host."""
    # A port's ":" is not allowed in a Windows file name (dev).
    return _dir() / "headers" / host.replace(":", "_")


def normalize(value: str) -> str:
    """The host (with its port) of a repo URL or a bare host name, lower case.

    `git@host:path` (ssh) gives its host too, though only https uses the login.
    """
    value = value.strip()
    if "://" not in value:
        value = value.split("@", 1)[-1].split(":", 1)[0] if "@" in value else value
        value = "https://" + value
    parts = urlsplit(value)
    host = (parts.hostname or "").lower()
    try:
        port = parts.port
    except ValueError:  # not a URL: a local path remote (C:\repo.git) and the like
        return ""
    return f"{host}:{port}" if port else host


def _load() -> dict[str, tuple[str, str]]:
    """Host -> (username, token)."""
    try:
        lines = _store_path().read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        return {}
    except OSError as exc:
        logger.warning("Cannot read %s: %s", _store_path(), exc)
        return {}
    logins: dict[str, tuple[str, str]] = {}
    for line in lines:
        parts = urlsplit(line.strip())
        if parts.hostname and parts.username and parts.password:
            logins[normalize(line)] = (unquote(parts.username), unquote(parts.password))
    return logins


def _save(logins: dict[str, tuple[str, str]]) -> None:
    lines = [
        f"https://{quote(username, safe='')}:{quote(token, safe='')}@{host}\n"
        for host, (username, token) in sorted(logins.items())
    ]
    # Owner-only: the file holds tokens.
    files.write_atomic(_store_path(), "".join(lines), private=True)


def _header(username: str, token: str) -> str:
    return "Basic " + base64.b64encode(f"{username}:{token}".encode()).decode()


def list_hosts() -> list[tuple[str, str]]:
    """(host, username) for every stored login."""
    return sorted((host, username) for host, (username, _) in _load().items())


def credentials(url_or_host: str) -> tuple[str, str] | None:
    """(username, token) for the host of a repo URL, or None to stay anonymous."""
    return _load().get(normalize(url_or_host))


def auth_header(url_or_host: str) -> str | None:
    """`Authorization` header value for the host of a repo URL."""
    login = credentials(url_or_host)
    return _header(*login) if login else None


def set_credentials(url_or_host: str, username: str, token: str) -> str:
    """Store a login, replacing any for the same host. Returns the host."""
    host = normalize(url_or_host)
    logins = _load()
    logins[host] = (username, token)
    _save(logins)
    files.write_atomic(header_path(host), _header(username, token), private=True)
    logger.info("Stored git login for %s (%s)", host, username)
    return host


def remove_credentials(url_or_host: str) -> bool:
    host = normalize(url_or_host)
    logins = _load()
    if logins.pop(host, None) is None:
        return False
    _save(logins)
    header_path(host).unlink(missing_ok=True)
    logger.info("Removed git login for %s", host)
    return True


def check_login(url: str, username: str, token: str) -> None:
    """Check a login against a repo, when `url` names one. A bare host cannot be checked."""
    # git_service reads the stored logins from this module, so it is imported here.
    from app.services import git_service

    url = url.strip()
    url = url if "://" in url else f"https://{url}"
    if not urlsplit(url).path.strip("/"):
        return
    try:
        git_service.list_refs(url, auth=(username, token))
    except git_service.GitError as exc:
        raise LoginCheckFailed(f"Login check failed: {exc}") from exc


def update_login(host: str, url: str, username: str, token: str) -> str | None:
    """Check and store a changed login; an empty token keeps the stored one.

    A new host moves the login. Returns the new host, or None when `host` has no login.
    """
    current = credentials(host)
    if current is None:
        return None
    token = token or current[1]
    check_login(url, username, token)
    if normalize(url) != normalize(host):
        remove_credentials(host)
    return set_credentials(url, username, token)


def git_env(url: str) -> dict[str, str]:
    """Environment that makes a git command send the login for `url`'s host.

    Passed through `GIT_CONFIG_*` rather than `-c`, so the token stays out of
    the process list, and rather than a credential file, which the repo owner
    (git runs as that user) could not read.
    """
    header = auth_header(url)
    if header is None or not url.startswith("https://"):
        return {}
    return {
        "GIT_CONFIG_COUNT": "1",
        "GIT_CONFIG_KEY_0": f"http.https://{normalize(url)}/.extraheader",
        "GIT_CONFIG_VALUE_0": f"Authorization: {header}",
    }
