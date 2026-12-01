"""App icons for the container and stack lists.

Docker has no icon field, so an icon is looked up in this order, first found wins:

1. The service's `drydock.icon` label: a URL, or a name in dashboard-icons.
2. dashboard-icons (homarr-labs), then selfh.st/icons for what it lacks: thousands of
   self-hosted apps, by names taken from the image (`lscr.io/linuxserver/jellyfin`
   gives `jellyfin`).
3. The favicon of the host the service is exposed on (`expose.host`).

Each lookup runs once: the icon, or the miss, is cached under `<data>/icons/`, so the
browser never calls out and a Pi downloads each icon a single time.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
import time
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin

import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)

LABEL = "drydock.icon"
CDN = "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons"
SELFHST_CDN = "https://cdn.jsdelivr.net/gh/selfhst/icons"
TIMEOUT = 5.0
INDEX_TIMEOUT = 20.0
# The index lists every icon with its aliases; the set grows slowly.
INDEX_MAX_AGE = 7 * 24 * 3600
# After a failed index download, wait this long before trying again.
INDEX_RETRY = 3600
# A miss is retried after a day: an app may get its icon, a host may come up.
MISS_MAX_AGE = 24 * 3600
MAX_ICON = 512 * 1024
MAX_PAGE = 512 * 1024

# Media types an <img> shows, and the file extension the cache stores them under.
EXTENSIONS = {
    "image/svg+xml": "svg",
    "image/png": "png",
    "image/webp": "webp",
    "image/jpeg": "jpg",
    "image/gif": "gif",
    "image/vnd.microsoft.icon": "ico",
    "image/x-icon": "ico",  # last, so the cache serves .ico as image/x-icon
}
MEDIA_TYPES = {ext: media for media, ext in EXTENSIONS.items()}

# Image name parts that name a role, not an app: `vaultwarden/server` is vaultwarden.
_GENERIC = {
    "server", "app", "web", "api", "backend", "frontend", "worker", "db", "core", "main",
    "docker", "image", "images", "service", "library", "official", "community", "latest",
}  # fmt: skip
_SUFFIXES = re.compile(r"[-_](server|app|web|ce|ee|oss|docker|official|community)$")

_index: dict[str, str] | None = None
_index_failed_at = 0.0
_index_lock = threading.Lock()
_key_locks: dict[str, threading.Lock] = {}
_key_locks_guard = threading.Lock()


def _normalize(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", name.lower())


def _cache_dir() -> Path:
    path = settings.data_path / "icons"
    path.mkdir(parents=True, exist_ok=True)
    return path


# --- Icon index ---------------------------------------------------------------------


def build_index(dashboard: dict[str, object], selfhst: list[object]) -> dict[str, str]:
    """{normalized name or alias: icon URL}, from both collections' index files.

    dashboard-icons first, selfh.st fills its gaps. Names win over aliases and
    display names, so an alias never hides a real icon.
    """
    names: dict[str, str] = {}
    others: dict[str, str] = {}
    for name, entry in dashboard.items():
        if not isinstance(entry, dict):
            continue
        base = str(entry.get("base") or "svg")
        if base not in ("svg", "png", "webp"):
            continue
        url = f"{CDN}/{base}/{name}.{base}"
        names.setdefault(_normalize(name), url)
        for alias in entry.get("aliases") or []:
            others.setdefault(_normalize(str(alias)), url)
    for entry in selfhst:
        if not isinstance(entry, dict) or not entry.get("Reference"):
            continue
        reference = str(entry["Reference"])
        formats = [fmt for fmt in ("SVG", "PNG", "WebP") if entry.get(fmt) == "Yes"]
        if not formats:
            continue
        ext = formats[0].lower()
        url = f"{SELFHST_CDN}/{ext}/{reference}.{ext}"
        names.setdefault(_normalize(reference), url)
        others.setdefault(_normalize(str(entry.get("Name") or "")), url)
    for key, url in others.items():
        names.setdefault(key, url)
    names.pop("", None)
    return names


def _read_index(path: Path) -> dict[str, str] | None:
    try:
        data = json.loads(path.read_text())
    except (OSError, ValueError):
        return None
    return {key: value for key, value in data.items() if isinstance(value, str)}


def _load_index() -> dict[str, str]:
    global _index, _index_failed_at
    with _index_lock:
        path = _cache_dir() / "index.json"
        fresh = path.exists() and time.time() - path.stat().st_mtime < INDEX_MAX_AGE
        if _index is not None and fresh:
            return _index
        if fresh:
            _index = _read_index(path)
            if _index is not None:
                return _index
        if time.time() - _index_failed_at > INDEX_RETRY:
            try:
                with httpx.Client(timeout=INDEX_TIMEOUT, follow_redirects=True) as client:
                    dashboard = client.get(f"{CDN}/metadata.json")
                    dashboard.raise_for_status()
                    selfhst = client.get(f"{SELFHST_CDN}/index.json")
                    selfhst.raise_for_status()
                    _index = build_index(dashboard.json(), selfhst.json())
                path.write_text(json.dumps(_index))
                return _index
            except (httpx.HTTPError, ValueError, OSError) as exc:
                _index_failed_at = time.time()
                logger.warning("Could not load the icon index: %s", exc)
        # A stale copy beats none.
        if _index is None and path.exists():
            _index = _read_index(path)
        return _index or {}


def image_names(image: str) -> list[str]:
    """Names an image may be known by, most specific first.

    `ghcr.io/immich-app/immich-server:v1` gives immich-server, immich, immich-app.
    """
    ref = image.split("@", 1)[0]
    slash = ref.rfind("/")
    if ":" in ref[slash + 1 :]:
        ref = ref[: ref.rfind(":")]
    parts = [part for part in ref.lower().split("/") if part]
    # A first part with a dot, a port or `localhost` is a registry.
    if len(parts) > 1 and ("." in parts[0] or ":" in parts[0] or parts[0] == "localhost"):
        parts = parts[1:]
    names: list[str] = []
    for part in reversed(parts):
        for name in (part, _SUFFIXES.sub("", part)):
            if name and name not in _GENERIC and name not in names:
                names.append(name)
    # Last, each word of the image name: `eclipse-mosquitto` is mosquitto.
    if parts:
        for word in reversed(re.split(r"[-_.]", parts[-1])):
            if len(word) > 2 and word not in _GENERIC and word not in names:
                names.append(word)
    return names


def find_icon(name: str, index: dict[str, str]) -> str | None:
    """The CDN URL of an icon, by name or alias."""
    return index.get(_normalize(re.sub(r"\.(svg|png|webp)$", "", name.strip())))


# --- Downloads ----------------------------------------------------------------------


def _download(url: str, limit: int) -> tuple[bytes, str, str] | None:
    """Body, media type and final URL, or None on any failure."""
    if not url.startswith(("http://", "https://")):
        return None
    try:
        with httpx.stream("GET", url, timeout=TIMEOUT, follow_redirects=True) as response:
            if response.status_code != 200:
                return None
            body = bytearray()
            for chunk in response.iter_bytes():
                body += chunk
                if len(body) > limit:
                    return None
            media = response.headers.get("content-type", "").split(";")[0].strip().lower()
            return bytes(body), media, str(response.url)
    except httpx.HTTPError:
        return None


def fetch_image(url: str) -> tuple[bytes, str] | None:
    """An image and its file extension, or None when it is not one an <img> shows."""
    found = _download(url, MAX_ICON)
    if found is None:
        return None
    body, media, _ = found
    ext = EXTENSIONS.get(media)
    if ext is None or not body:
        return None
    return body, ext


class _IconLinks(HTMLParser):
    """`<link rel="...icon..." href=...>` of a page, in order."""

    def __init__(self) -> None:
        super().__init__()
        self.links: list[tuple[str, str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag != "link":
            return
        values = {key: value or "" for key, value in attrs}
        rel = values.get("rel", "").lower()
        tokens = rel.split()
        declared = "icon" in tokens or any(token.startswith("apple-touch-icon") for token in tokens)
        if declared and values.get("href"):
            self.links.append((rel, values.get("type", "").lower(), values["href"]))


def _rank(link: tuple[str, str, str]) -> int:
    rel, media, href = link
    if "apple-touch-icon" in rel:
        return 0  # 180 px PNG: sharp at any size
    if media == "image/svg+xml" or href.lower().split("?")[0].endswith(".svg"):
        return 1
    return 2


def favicon(host: str) -> tuple[bytes, str] | None:
    """The icon a site declares on its home page, else its /favicon.ico."""
    base = f"https://{host}/"
    page = _download(base, MAX_PAGE)
    if page is not None:
        body, media, final_url = page
        if media == "text/html":
            parser = _IconLinks()
            try:
                parser.feed(body.decode("utf-8", errors="replace"))
            except Exception:  # noqa: BLE001 - a broken page only costs its icon
                parser.links = []
            for link in sorted(parser.links, key=_rank):
                found = fetch_image(urljoin(final_url, link[2]))
                if found:
                    return found
        base = urljoin(final_url, "/")
    return fetch_image(urljoin(base, "/favicon.ico"))


# --- Resolution and cache -----------------------------------------------------------


def _image_repo(image: str) -> str:
    """The image without its tag or digest: a new version keeps its icon."""
    ref = image.split("@", 1)[0]
    slash = ref.rfind("/")
    if ":" in ref[slash + 1 :]:
        ref = ref[: ref.rfind(":")]
    return ref.lower()


def cache_key(icon: str, image: str, host: str) -> str:
    raw = json.dumps([icon.strip(), _image_repo(image), host.strip().lower()])
    return hashlib.sha256(raw.encode()).hexdigest()[:32]


def _lookup(icon: str, image: str, host: str) -> tuple[bytes, str] | None:
    icon = icon.strip()
    if icon.startswith(("http://", "https://")):
        found = fetch_image(icon)
        if found:
            return found
    elif icon or image:
        index = _load_index()
        for name in ([icon] if icon else []) + image_names(image):
            url = find_icon(name, index)
            found = fetch_image(url) if url else None
            if found:
                return found
    if host:
        return favicon(host)
    return None


def _lock_for(key: str) -> threading.Lock:
    with _key_locks_guard:
        return _key_locks.setdefault(key, threading.Lock())


def resolve(*, icon: str = "", image: str = "", host: str = "") -> tuple[Path, str] | None:
    """The cached icon file and its media type, looked up on first use. None: no icon."""
    if not (icon.strip() or image.strip() or host.strip()):
        return None
    key = cache_key(icon, image, host)
    directory = _cache_dir()
    # One download per icon, however many rows ask for it at once.
    with _lock_for(key):
        for ext, media in MEDIA_TYPES.items():
            path = directory / f"{key}.{ext}"
            if path.exists():
                return path, media
        miss = directory / f"{key}.miss"
        if miss.exists() and time.time() - miss.stat().st_mtime < MISS_MAX_AGE:
            return None
        found = _lookup(icon, image, host)
        if found is None:
            miss.touch()
            return None
        body, ext = found
        path = directory / f"{key}.{ext}"
        path.write_bytes(body)
        miss.unlink(missing_ok=True)
        return path, MEDIA_TYPES[ext]
