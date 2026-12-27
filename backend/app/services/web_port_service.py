"""Which published ports answer HTTP or HTTPS, so the lists can link to them.

A port is probed from DryDock: a TLS handshake first, then a plain request.
A plain HTTP server answers a TLS hello with an error, and nginx answers a plain
request on its TLS port with an HTTP 400, so TLS goes first. Only the start of the
answer is read (`HTTP/`); nothing follows redirects or loads a page.

Inside a container, the host is reached through the gateway of DryDock's network,
where Docker's published ports answer too. Results are cached per container start
and port, so a list that reloads does not probe again.
"""

from __future__ import annotations

import ipaddress
import logging
import socket
import ssl
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from app.schemas.container import Container, WebPort
from app.services import docker_service, host_path_service

logger = logging.getLogger(__name__)

PROBE_TIMEOUT = 0.8
CACHE_SECONDS = 600
_WORKERS = 8

_cache: dict[tuple[str, str, int], tuple[float, str | None]] = {}
_lock = threading.Lock()
_host: str | None = None


def _host_address() -> str:
    """The host as DryDock reaches it: its network's gateway, else the loopback."""
    global _host
    if _host is None:
        container_id = host_path_service.own_container_id()
        address = None
        if container_id:
            try:
                address = docker_service.host_address(container_id)
            except docker_service.DockerUnavailable:
                address = None
        # Not in a container (dev), or a custom hostname: the host is this machine.
        _host = address or "127.0.0.1"
    return _host


def _answers_http(sock: socket.socket, host: str) -> bool:
    sock.sendall(f"HEAD / HTTP/1.0\r\nHost: {host}\r\n\r\n".encode())
    return sock.recv(5) == b"HTTP/"


def probe(host: str, port: int) -> str | None:
    """'https', 'http', or None when the port does not answer HTTP."""
    context = ssl.create_default_context()
    # Self-signed certificates are common on a LAN; this only asks what the port speaks.
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    try:
        with (
            socket.create_connection((host, port), timeout=PROBE_TIMEOUT) as raw,
            context.wrap_socket(raw) as tls,
        ):
            if _answers_http(tls, host):
                return "https"
    except ConnectionRefusedError:
        return None  # nothing listens: no need to try plain HTTP
    except (OSError, ssl.SSLError):
        pass
    try:
        with socket.create_connection((host, port), timeout=PROBE_TIMEOUT) as plain:
            if _answers_http(plain, host):
                return "http"
    except OSError:
        pass
    return None


def _target(host_ip: str | None, host: str) -> str | None:
    """Where to probe a port bound to `host_ip`, or None if DryDock cannot reach it."""
    if not host_ip or host_ip in ("0.0.0.0", "::"):
        return host
    try:
        loopback = ipaddress.ip_address(host_ip).is_loopback
    except ValueError:
        return None
    # A port bound to the loopback only answers on the host itself.
    if loopback:
        return host_ip if host == "127.0.0.1" else None
    return host_ip


def web_ports(containers: list[Container]) -> dict[str, list[WebPort]]:
    """The HTTP(S) ports of each running container, keyed by container ID."""
    host = _host_address()
    now = time.monotonic()
    found: dict[str, list[WebPort]] = {}
    pending: list[tuple[tuple[str, str, int], str, str, int, str | None]] = []
    for container in containers:
        if container.state != "running":
            continue
        start = container.started_at.isoformat() if container.started_at else ""
        seen: set[int] = set()
        for port in container.ports:
            # Docker lists a binding per address family (0.0.0.0 and ::): probe once.
            if port.protocol != "tcp" or not port.public_port or port.public_port in seen:
                continue
            seen.add(port.public_port)
            target = _target(port.host_ip, host)
            if target is None:
                continue
            key = (container.id, start, port.public_port)
            with _lock:
                cached = _cache.get(key)
            if cached and now - cached[0] < CACHE_SECONDS:
                if cached[1]:
                    found.setdefault(container.id, []).append(
                        WebPort(port=port.public_port, scheme=cached[1], host_ip=port.host_ip)
                    )
                continue
            pending.append((key, container.id, target, port.public_port, port.host_ip))

    if pending:
        with ThreadPoolExecutor(max_workers=_WORKERS) as pool:
            schemes = list(pool.map(lambda item: probe(item[2], item[3]), pending))
        with _lock:
            for (key, *_), scheme in zip(pending, schemes, strict=True):
                _cache[key] = (now, scheme)
            # Drop entries of containers that stopped or restarted long ago.
            for key in [key for key, (at, _) in _cache.items() if now - at > CACHE_SECONDS]:
                del _cache[key]
        for (_, container_id, _, public_port, host_ip), scheme in zip(
            pending, schemes, strict=True
        ):
            if scheme:
                found.setdefault(container_id, []).append(
                    WebPort(port=public_port, scheme=scheme, host_ip=host_ip)
                )

    for ports in found.values():
        ports.sort(key=lambda web: web.port)
    return found
