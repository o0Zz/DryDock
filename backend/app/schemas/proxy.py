from pydantic import BaseModel, Field


class ServiceExposure(BaseModel):
    service: str
    exposed: bool
    hosts: list[str] = []
    # Container port the proxy forwards to.
    port: int | None = None
    # Reachable from any IP: `expose.private=false`.
    public: bool = False
    # Ports the service declares (`ports` targets, `expose`), to suggest one.
    ports: list[int] = []
    # Why the service cannot be exposed (e.g. `network_mode: service:vpn`), or None.
    blocked: str | None = None
    # It still has hand-written `traefik.*` labels; exposing drops them.
    legacy: bool = False
    # `drydock.update=auto`: the scheduled auto-update may recreate it.
    auto_update: bool = False
    # `drydock.icon`: an icon URL or a dashboard-icons name; None picks one from the image.
    icon: str | None = None


class ProxyRoute(BaseModel):
    project_id: str
    project_name: str
    service: str
    hosts: list[str]
    port: int | None = None
    public: bool
    running: bool


class ProxyContainer(BaseModel):
    id: str
    name: str
    running: bool
    # For the proxy: its `drydock.proxy` label, else its image name (`traefik`).
    kind: str | None = None


class ProxyAllowlist(BaseModel):
    """Who a private route answers, as the proxy sync sees it."""

    lan_ranges: list[str]
    trusted_ips: list[str]
    # The public IP the sync last wrote to its allowlist file; None when it writes none.
    public_ip: str | None = None
    # ALLOWLIST_FILE is set on the sync, so the file (and the public IP) can be read.
    allowlist_file: bool = False


class ProxyOverview(BaseModel):
    domain: str
    network: str
    # None when Docker is unreachable; the route list still comes from the files.
    container: ProxyContainer | None = None
    # The proxy sync, which turns the expose.* labels into the proxy's config.
    sync: ProxyContainer | None = None
    network_exists: bool | None = None
    docker_available: bool = True
    # Image the proxy stack template runs the sync from: DryDock's own.
    drydock_image: str
    routes: list[ProxyRoute] = []
    # Admin only: who private routes answer. None without a sync or without access.
    allowlist: ProxyAllowlist | None = None


class ExposureContent(BaseModel):
    # The editor's content, saved or not: the change lands in the editor first.
    content: str


class ExposeRequest(ExposureContent):
    service: str = Field(min_length=1, max_length=255)
    # A full host name, or a bare sub-domain completed with the proxy domain.
    host: str = Field(min_length=1, max_length=253)
    port: int = Field(ge=1, le=65535)
    public: bool = False


class UnexposeRequest(ExposureContent):
    service: str = Field(min_length=1, max_length=255)


class AutoUpdateRequest(ExposureContent):
    service: str = Field(min_length=1, max_length=255)
    enabled: bool


class IconRequest(ExposureContent):
    service: str = Field(min_length=1, max_length=255)
    # A dashboard-icons name or an http(s) URL; empty drops the label.
    icon: str = Field(default="", max_length=500, pattern=r"^$|^https?://\S+$|^[A-Za-z0-9._-]+$")
