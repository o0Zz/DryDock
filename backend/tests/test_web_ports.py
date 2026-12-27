import socket
import threading
from collections.abc import Iterator
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from app.schemas.container import Container, ContainerPort
from app.services import web_port_service


class _Quiet(BaseHTTPRequestHandler):
    def do_HEAD(self) -> None:  # noqa: N802 - http.server's naming
        self.send_response(200)
        self.end_headers()

    def log_message(self, *args: object) -> None:
        pass


@pytest.fixture
def http_port() -> Iterator[int]:
    server = HTTPServer(("127.0.0.1", 0), _Quiet)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield server.server_address[1]
    server.shutdown()
    server.server_close()


@pytest.fixture
def banner_port() -> Iterator[int]:
    """A TCP service that greets first and does not speak HTTP, like SSH."""
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    listener.listen()
    stop = threading.Event()

    def serve() -> None:
        listener.settimeout(0.2)
        while not stop.is_set():
            try:
                conn, _ = listener.accept()
            except OSError:
                continue
            with conn:
                conn.sendall(b"SSH-2.0-test\r\n")

    thread = threading.Thread(target=serve, daemon=True)
    thread.start()
    yield listener.getsockname()[1]
    stop.set()
    thread.join()
    listener.close()


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def test_probe_finds_plain_http(http_port: int) -> None:
    assert web_port_service.probe("127.0.0.1", http_port) == "http"


def test_probe_ignores_other_protocols(banner_port: int) -> None:
    assert web_port_service.probe("127.0.0.1", banner_port) is None


def test_probe_closed_port() -> None:
    assert web_port_service.probe("127.0.0.1", _free_port()) is None


@pytest.mark.parametrize(
    ("host_ip", "host", "expected"),
    [
        (None, "172.18.0.1", "172.18.0.1"),
        ("0.0.0.0", "172.18.0.1", "172.18.0.1"),
        ("::", "172.18.0.1", "172.18.0.1"),
        ("192.168.1.5", "172.18.0.1", "192.168.1.5"),
        # The loopback of the host is not the loopback of DryDock's container.
        ("127.0.0.1", "172.18.0.1", None),
        ("127.0.0.1", "127.0.0.1", "127.0.0.1"),
    ],
)
def test_target(host_ip: str | None, host: str, expected: str | None) -> None:
    assert web_port_service._target(host_ip, host) == expected


def _container(cid: str, state: str, ports: list[ContainerPort]) -> Container:
    return Container(
        id=cid,
        name=cid,
        image="app:1",
        status=state,
        state=state,
        created_at=datetime.now(tz=UTC),
        started_at=datetime(2026, 1, 1, tzinfo=UTC),
        ports=ports,
    )


def test_web_ports_probes_running_tcp_once_and_caches(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[tuple[str, int]] = []

    def fake_probe(host: str, port: int) -> str | None:
        calls.append((host, port))
        return {8080: "http", 8443: "https"}.get(port)

    monkeypatch.setattr(web_port_service, "probe", fake_probe)
    monkeypatch.setattr(web_port_service, "_host", "172.18.0.1")
    monkeypatch.setattr(web_port_service, "_cache", {})
    containers = [
        _container(
            "a",
            "running",
            [
                ContainerPort(private_port=80, public_port=8080, host_ip="0.0.0.0"),
                ContainerPort(private_port=80, public_port=8080, host_ip="::"),
                ContainerPort(private_port=443, public_port=8443, host_ip="0.0.0.0"),
                ContainerPort(private_port=5432, public_port=5432, host_ip="0.0.0.0"),
                ContainerPort(private_port=53, public_port=53, protocol="udp"),
                ContainerPort(private_port=9000),
            ],
        ),
        _container("b", "exited", [ContainerPort(private_port=80, public_port=8081)]),
    ]

    found = web_port_service.web_ports(containers, via="192.168.10.100")

    assert [(web.port, web.scheme, web.host) for web in found["a"]] == [
        (8080, "http", "192.168.10.100"),
        (8443, "https", "192.168.10.100"),
    ]
    assert "b" not in found
    assert sorted(calls) == [("172.18.0.1", 5432), ("172.18.0.1", 8080), ("172.18.0.1", 8443)]

    calls.clear()
    assert web_port_service.web_ports(containers, via="192.168.10.100") == found
    assert calls == []


@pytest.mark.parametrize(
    ("host_ip", "via", "configured", "expected"),
    [
        # A port bound to one address is opened there.
        ("192.168.1.5", "drydock.example.com", "", "192.168.1.5"),
        # The setting wins over everything else.
        ("0.0.0.0", "192.168.10.100", "nas.lan", "nas.lan"),
        # DryDock opened by IP or by a single-label name: the same address.
        ("0.0.0.0", "192.168.10.100", "", "192.168.10.100"),
        (None, "nas", "", "nas"),
        ("::", "[fd00::5]", "", "[fd00::5]"),
        # Opened through a domain name: the host's LAN address, not the public route.
        ("0.0.0.0", "drydock.example.com", "", "192.168.10.100"),
        ("127.0.0.1", "drydock.example.com", "", "192.168.10.100"),
    ],
)
def test_link_host(
    monkeypatch: pytest.MonkeyPatch,
    host_ip: str | None,
    via: str,
    configured: str,
    expected: str,
) -> None:
    monkeypatch.setattr(web_port_service, "lan_address", lambda: "192.168.10.100")
    assert web_port_service.link_host(host_ip, via, configured) == expected


def test_link_host_without_lan_address_keeps_the_domain(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(web_port_service, "lan_address", lambda: None)
    assert web_port_service.link_host("0.0.0.0", "drydock.example.com", "") == "drydock.example.com"


def test_first_ipv4_skips_loopback_and_ipv6() -> None:
    assert web_port_service._first_ipv4("127.0.0.1 fd00::1 192.168.10.100 172.17.0.1") == (
        "192.168.10.100"
    )
    assert web_port_service._first_ipv4("") is None


def test_lan_address_reads_the_host_route(monkeypatch: pytest.MonkeyPatch) -> None:
    scripts: list[str] = []

    def fake_run(script: str, **options: object) -> str:
        scripts.append(script)
        assert options["host_network"] is True
        return "192.168.10.100\n192.168.10.100 172.17.0.1\n"

    monkeypatch.setattr(web_port_service, "_lan", None)
    monkeypatch.setattr(web_port_service.host_path_service, "own_container_id", lambda: "abc")
    monkeypatch.setattr(web_port_service.host_path_service, "helper_image", lambda: "drydock")
    monkeypatch.setattr(web_port_service.docker_service, "host_address", lambda _: "172.18.0.1")
    monkeypatch.setattr(web_port_service.helper_containers, "run_on_host", fake_run)

    assert web_port_service.lan_address() == "192.168.10.100"
    assert web_port_service.lan_address() == "192.168.10.100"
    assert len(scripts) == 1  # cached
