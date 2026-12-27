from datetime import datetime

from pydantic import BaseModel, Field


class ContainerPort(BaseModel):
    private_port: int
    public_port: int | None = None
    protocol: str = "tcp"
    host_ip: str | None = None


class Container(BaseModel):
    id: str
    name: str
    image: str
    # The image the container runs. It differs from the tag's current image once
    # the tag is rebuilt or pulled and the container not yet recreated.
    image_id: str | None = None
    # From the image's org.opencontainers.image.version label; tells what a
    # floating tag like `latest` actually runs.
    image_version: str | None = None
    status: str
    state: str
    created_at: datetime
    ports: list[ContainerPort]
    compose_project: str | None = None
    compose_service: str | None = None
    # Compose file(s) this container was deployed from, per Docker's label.
    compose_config_files: str | None = None
    restart_policy: str | None = None
    restart_count: int = 0
    # Health check result: "healthy", "unhealthy" or "starting"; None without a check.
    health: str | None = None
    # Last start and stop; None when it never happened. Uptime is now - started_at.
    started_at: datetime | None = None
    finished_at: datetime | None = None
    # `drydock.update=auto`: the scheduled auto-update may pull and recreate it.
    auto_update: bool = False
    # `drydock.icon`: an icon URL or a dashboard-icons name, for the lists.
    icon: str | None = None
    # First name of `expose.host`, as written: its site's favicon is an icon fallback.
    expose_host: str | None = None


class WebPort(BaseModel):
    """A published port that answers HTTP or HTTPS, to link to."""

    port: int
    scheme: str  # "http" or "https"
    # The address Docker binds the port to; None or 0.0.0.0/:: means every address.
    host_ip: str | None = None
    # Where the browser opens it (`web_port_service.link_host`).
    host: str = ""


class ContainerRename(BaseModel):
    # Docker's own rule for container names.
    name: str = Field(min_length=2, max_length=255, pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_.-]+$")


class EnvVar(BaseModel):
    key: str
    value: str


class MountInfo(BaseModel):
    type: str
    source: str | None = None
    destination: str
    mode: str | None = None
    rw: bool = True


class NetworkInfo(BaseModel):
    name: str
    ip_address: str | None = None
    gateway: str | None = None
    mac_address: str | None = None


class ContainerDetail(Container):
    """Curated `docker inspect` view for the container detail page."""

    command: list[str] | None = None
    entrypoint: list[str] | None = None
    working_dir: str | None = None
    user: str | None = None
    hostname: str | None = None
    exit_code: int | None = None
    env: list[EnvVar] = []
    # False when env values were masked for a non-admin viewer.
    env_revealed: bool = False
    mounts: list[MountInfo] = []
    networks: list[NetworkInfo] = []
    labels: dict[str, str] = {}
    # Full inspect payload; admins only, since it includes env values.
    raw: dict | None = None


class ContainerStats(BaseModel):
    id: str
    name: str
    cpu_percent: float
    memory_usage: int
    memory_limit: int
    memory_percent: float
    network_rx: int
    network_tx: int
    block_read: int
    block_write: int
    pids: int | None = None


class StatsSample(BaseModel):
    """One point of a container's recent CPU and memory history."""

    at: datetime
    cpu_percent: float
    memory_usage: int
