"""Which published ports answer HTTP or HTTPS, so the lists can link to them.

A port is probed from DryDock: a TLS handshake first, then a plain request.
A plain HTTP server answers a TLS hello with an error, and nginx answers a plain
request on its TLS port with an HTTP 400, so TLS goes first. Only the start of the
answer is read (`HTTP/`); nothing follows redirects or loads a page.

Inside a container, the host is reached through the gateway of DryDock's network,
where Docker's published ports answer too. Results are cached per container start
and port, so a list that reloads does not probe again.

The link needs an address the browser reaches directly. DryDock opened by IP or by a
LAN name: that same address. DryDock opened through a domain name (its proxy route):
that name leads to the public IP, so the link takes the host's LAN address instead,
read once from the host's default route. The `web_link_host` setting overrides both.
"""

from __future__ import annotations

import ipaddress
import logging
import socket
import ssl
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

from app.schemas.container import Container, WebPort
from app.services import docker_service, helper_containers, host_path_service

logger = logging.getLogger(__name__)

PROBE_TIMEOUT = 0.8
CACHE_SECONDS = 600
_WORKERS = 8

_cache: dict[tuple[str, str, int], tuple[float, str | None]] = {}
_lock = threading.Lock()
_host: str | None = None
# The host's LAN address, and when it was read (None: not yet).
_lan: tuple[float, str | None] | None = None
LAN_CACHE_SECONDS = 3600

# The source address of the host's default route: its LAN address. `ip route get`
# sends nothing. `hostname -I` is the fallback where `ip` is missing.
_LAN_SCRIPT = (
    "ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \\([0-9.]*\\).*/\\1/p'; "
    "hostname -I 2>/dev/null"
)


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


def _first_ipv4(output: str) -> str | None:
    for word in output.split():
        try:
            address = ipaddress.ip_address(word)
        except ValueError:
            continue
        if address.version == 4 and not address.is_loopback:
            return word
    return None


def lan_address() -> str | None:
    """The host's LAN address, read from a host-network helper; None outside Docker."""
    global _lan
    now = time.monotonic()
    if _lan is not None and now - _lan[0] < LAN_CACHE_SECONDS:
        return _lan[1]
    address = None
    container_id = host_path_service.own_container_id()
    try:
        # Outside a container (dev) the browser runs on this machine: no helper needed.
        if container_id and docker_service.host_address(container_id):
            output = helper_containers.run_on_host(
                _LAN_SCRIPT, image=host_path_service.helper_image(), host_network=True
            )
            address = _first_ipv4(output)
    except (docker_service.DockerUnavailable, docker_service.HostCommandFailed) as exc:
        logger.warning("Could not read the host's LAN address: %s", exc)
    _lan = (now, address)
    return address


def _is_direct(name: str) -> bool:
    """An IP or a single-label name: the browser reaches the host by it, not via a proxy."""
    try:
        ipaddress.ip_address(name.strip("[]"))
        return True
    except ValueError:
        return "." not in name


def link_host(host_ip: str | None, via: str, configured: str) -> str:
    """Where the browser opens a port bound to `host_ip`, DryDock being opened at `via`."""
    if host_ip and host_ip not in ("0.0.0.0", "::"):
        try:
            if not ipaddress.ip_address(host_ip).is_loopback:
                return host_ip
        except ValueError:
            pass
    if configured:
        return configured
    if _is_direct(via):
        return via
    return lan_address() or via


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


@dataclass(frozen=True)
class _Candidate:
    key: tuple[str, str, int]  # container ID, start time, public port: the cache key
    container_id: str
    target: str
    port: int
    host_ip: str | None


def _candidates(containers: list[Container], host: str) -> list[_Candidate]:
    """The published TCP ports of the running containers that DryDock can reach."""
    found: list[_Candidate] = []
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
            if target is not None:
                found.append(
                    _Candidate(
                        (container.id, start, port.public_port),
                        container.id,
                        target,
                        port.public_port,
                        port.host_ip,
                    )
                )
    return found


def _schemes(candidates: list[_Candidate]) -> list[str | None]:
    """Each candidate's scheme: from the cache, else probed (in parallel)."""
    now = time.monotonic()
    with _lock:
        cached = [_cache.get(candidate.key) for candidate in candidates]
    fresh = [entry if entry and now - entry[0] < CACHE_SECONDS else None for entry in cached]
    schemes = [entry[1] if entry else None for entry in fresh]
    pending = [index for index, entry in enumerate(fresh) if entry is None]
    if pending:
        with ThreadPoolExecutor(max_workers=_WORKERS) as pool:
            probed = list(
                pool.map(lambda i: probe(candidates[i].target, candidates[i].port), pending)
            )
        with _lock:
            for index, scheme in zip(pending, probed, strict=True):
                schemes[index] = scheme
                _cache[candidates[index].key] = (now, scheme)
            # Drop entries of containers that stopped or restarted long ago.
            for key in [key for key, (at, _) in _cache.items() if now - at > CACHE_SECONDS]:
                del _cache[key]
    return schemes


def web_ports(
    containers: list[Container], *, via: str = "localhost", configured: str = ""
) -> dict[str, list[WebPort]]:
    """The HTTP(S) ports of each running container, keyed by container ID.

    `via` is the host name the browser opened DryDock with, `configured` the
    `web_link_host` setting: together they give each link's host (`link_host`).
    """
    candidates = _candidates(containers, _host_address())
    found: dict[str, list[WebPort]] = {}
    for candidate, scheme in zip(candidates, _schemes(candidates), strict=True):
        if scheme:
            found.setdefault(candidate.container_id, []).append(
                WebPort(
                    port=candidate.port,
                    scheme=scheme,
                    host_ip=candidate.host_ip,
                    host=link_host(candidate.host_ip, via, configured),
                )
            )
    for ports in found.values():
        ports.sort(key=lambda web: web.port)
    return found
