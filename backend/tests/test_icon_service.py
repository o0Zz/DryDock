"""App icons: names from images, the dashboard-icons index, favicons and the cache."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.config import settings
from app.services import icon_service, proxy_service

SVG = b'<svg xmlns="http://www.w3.org/2000/svg"/>'
PNG = b"\x89PNG fake"

INDEX = icon_service.build_index(
    {
        "jellyfin": {"base": "svg", "aliases": []},
        "home-assistant": {"base": "png", "aliases": ["hass"]},
        "adguard-home": {"base": "svg", "aliases": []},
        "vaultwarden": {"base": "svg", "aliases": ["bitwarden-rs"]},
    },
    [
        {"Name": "Immich", "Reference": "immich", "SVG": "Yes", "PNG": "Yes"},
        {"Name": "Jellyfin", "Reference": "jellyfin", "SVG": "Yes"},
        {"Name": "Only WebP", "Reference": "only-webp", "SVG": "No", "WebP": "Yes"},
    ],
)


@pytest.mark.parametrize(
    ("image", "names"),
    [
        ("lscr.io/linuxserver/jellyfin:latest", ["jellyfin", "linuxserver"]),
        ("ghcr.io/immich-app/immich-server:v1.2", ["immich-server", "immich", "immich-app"]),
        ("vaultwarden/server@sha256:abc", ["vaultwarden"]),
        ("postgres:16", ["postgres"]),
        ("localhost:5000/team/app", ["team"]),
        ("eclipse-mosquitto:2", ["eclipse-mosquitto", "mosquitto", "eclipse"]),
        ("registry:5000/web", []),
    ],
)
def test_image_names(image: str, names: list[str]) -> None:
    assert icon_service.image_names(image) == names


@pytest.mark.parametrize(
    ("name", "url"),
    [
        ("jellyfin", f"{icon_service.CDN}/svg/jellyfin.svg"),
        ("homeassistant", f"{icon_service.CDN}/png/home-assistant.png"),
        ("hass", f"{icon_service.CDN}/png/home-assistant.png"),
        ("AdGuardHome", f"{icon_service.CDN}/svg/adguard-home.svg"),
        ("jellyfin.png", f"{icon_service.CDN}/svg/jellyfin.svg"),
        ("immich", f"{icon_service.SELFHST_CDN}/svg/immich.svg"),
        ("onlywebp", f"{icon_service.SELFHST_CDN}/webp/only-webp.webp"),
        ("unknown", None),
    ],
)
def test_find_icon_by_name_or_alias(name: str, url: str | None) -> None:
    assert icon_service.find_icon(name, INDEX) == url


@pytest.fixture
def icons(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> dict[str, tuple[bytes, str, str]]:
    """Fake web: URL to (body, media type, final URL). Records every request."""
    monkeypatch.setattr(settings, "data_path", tmp_path)
    monkeypatch.setattr(icon_service, "_load_index", lambda: INDEX)
    web: dict[str, tuple[bytes, str, str]] = {}
    requested: list[str] = []

    def download(url: str, limit: int) -> tuple[bytes, str, str] | None:
        requested.append(url)
        return web.get(url)

    monkeypatch.setattr(icon_service, "_download", download)
    web["requested"] = requested  # type: ignore[assignment]
    return web


def _requested(web: dict) -> list[str]:
    return web["requested"]  # type: ignore[return-value]


def test_resolve_from_image_then_cache(icons: dict) -> None:
    url = f"{icon_service.CDN}/svg/jellyfin.svg"
    icons[url] = (SVG, "image/svg+xml", url)
    path, media = icon_service.resolve(image="lscr.io/linuxserver/jellyfin:10.9")
    assert (path.read_bytes(), media) == (SVG, "image/svg+xml")
    # Another tag of the same image reuses the file, without a download.
    again = icon_service.resolve(image="lscr.io/linuxserver/jellyfin:latest")
    assert again == (path, media)
    assert _requested(icons) == [url]


def test_label_name_beats_the_image(icons: dict) -> None:
    url = f"{icon_service.CDN}/png/home-assistant.png"
    icons[url] = (PNG, "image/png", url)
    _, media = icon_service.resolve(icon="hass", image="lscr.io/linuxserver/jellyfin")
    assert media == "image/png"


def test_label_url(icons: dict) -> None:
    icons["https://example.org/logo.png"] = (PNG, "image/png", "https://example.org/logo.png")
    path, _ = icon_service.resolve(icon="https://example.org/logo.png")
    assert path.read_bytes() == PNG


def test_favicon_from_the_page(icons: dict) -> None:
    page = (
        b'<html><head><link rel="icon" href="/fav.svg">'
        b'<link rel="apple-touch-icon" href="/touch.png"></head></html>'
    )
    icons["https://boursy.example.org/"] = (page, "text/html", "https://boursy.example.org/")
    icons["https://boursy.example.org/touch.png"] = (PNG, "image/png", "")
    icons["https://boursy.example.org/fav.svg"] = (SVG, "image/svg+xml", "")
    path, media = icon_service.resolve(image="boursy-web", host="boursy.example.org")
    # The apple-touch-icon is a sharp PNG: it wins over the declared favicon.
    assert (path.read_bytes(), media) == (PNG, "image/png")


def test_favicon_ico_fallback(icons: dict) -> None:
    icons["https://app.example.org/favicon.ico"] = (b"ico", "image/x-icon", "")
    _, media = icon_service.resolve(host="app.example.org")
    assert media == "image/x-icon"


def test_not_an_image_is_refused(icons: dict) -> None:
    icons["https://example.org/x"] = (b"<html>", "text/html", "https://example.org/x")
    assert icon_service.resolve(icon="https://example.org/x") is None


def test_miss_is_cached(icons: dict) -> None:
    assert icon_service.resolve(image="nothing/here") is None
    count = len(_requested(icons))
    assert icon_service.resolve(image="nothing/here") is None
    assert len(_requested(icons)) == count


def test_nothing_to_look_up() -> None:
    assert icon_service.resolve() is None


def test_set_icon_keeps_comments() -> None:
    content = "services:\n  web:\n    image: nginx  # the site\n"
    updated = proxy_service.set_icon(content, service="web", icon="nginx")
    assert "# the site" in updated
    assert proxy_service.services(updated)[0].icon == "nginx"
    assert proxy_service.services(
        proxy_service.set_icon(updated, service="web", icon="")
    )[0].icon is None


def test_icon_request_refuses_odd_values(client: TestClient) -> None:
    body = {"content": "services: {}", "service": "web", "icon": "a b"}
    assert client.post("/api/proxy/projects/x/icon", json=body).status_code == 422


@pytest.fixture
def icon_settings(monkeypatch: pytest.MonkeyPatch) -> dict:
    from app.api import icons as icons_api

    config = {"app_icons_enabled": True, "proxy_domain": "example.org"}
    monkeypatch.setattr(icons_api.settings_service, "get_all", lambda _db: config)
    return config


def test_icon_route_serves_with_a_sandbox(
    client: TestClient, icon_settings: dict, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    icon = tmp_path / "a.svg"
    icon.write_bytes(SVG)
    asked: list[dict] = []

    def resolve(**source: str) -> tuple[Path, str]:
        asked.append(source)
        return icon, "image/svg+xml"

    monkeypatch.setattr(icon_service, "resolve", resolve)
    response = client.get("/api/icons", params={"image": "nginx", "host": "boursy"})
    assert response.status_code == 200
    assert response.content == SVG
    assert "sandbox" in response.headers["content-security-policy"]
    # A bare host name gets the proxy domain.
    assert asked == [{"icon": "", "image": "nginx", "host": "boursy.example.org"}]


def test_icon_route_off(client: TestClient, icon_settings: dict) -> None:
    icon_settings["app_icons_enabled"] = False
    assert client.get("/api/icons", params={"image": "nginx"}).status_code == 404
