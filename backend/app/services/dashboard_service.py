"""The dashboard's counts and "needs attention" lists, in one call."""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.schemas.container import Container
from app.schemas.dashboard import ContainerAlert, DashboardStats, ImageRisk, ImageUpdate
from app.services import (
    docker_service,
    history_service,
    host_updates_service,
    image_sources,
    repo_service,
)

# How many images the "needs attention" lists show; the page links to the rest.
_LIST_LIMIT = 5


def _needs_attention(container: Container) -> bool:
    return container.state == "restarting" or container.health == "unhealthy"


def stats(db: Session) -> DashboardStats:
    """Counts and lists; Docker facts are left out, with `docker_error`, when it is down."""
    result = DashboardStats()

    projects = repo_service.discover_projects()
    result.projects = len(projects)
    result.services = sum(len(project.services) for project in projects)

    try:
        containers = docker_service.list_containers(all_states=True)
        result.containers_running = sum(
            1 for container in containers if container.state == "running"
        )
        result.containers_stopped = len(containers) - result.containers_running
        result.unhealthy_containers = [
            ContainerAlert(id=container.id, name=container.name, status=container.status)
            for container in containers
            if _needs_attention(container)
        ]
        result.volumes = len(docker_service.list_volumes())
        result.host = docker_service.host_info()
    except docker_service.DockerUnavailable as exc:
        result.docker_error = str(exc)

    tracked = set(image_sources.all_known_images())
    result.images_tracked = len(tracked)

    # Scan and update history keep images that were since removed or replaced by
    # a newer tag; counting them would keep the dashboard red after an update.
    scans = [scan for scan in history_service.scans(db) if scan.image in tracked]
    result.images_scanned = len(scans)
    result.images_critical = sum(1 for scan in scans if scan.critical > 0)
    result.images_high = sum(1 for scan in scans if scan.high > 0)
    result.critical_total = sum(scan.critical for scan in scans)
    result.high_total = sum(scan.high for scan in scans)
    if scans:
        result.last_scan_at = max(scan.scanned_at for scan in scans)
    worst = sorted(
        (scan for scan in scans if scan.critical or scan.high),
        key=lambda scan: (scan.critical, scan.high),
        reverse=True,
    )
    result.most_vulnerable = [
        ImageRisk(image=scan.image, critical=scan.critical, high=scan.high)
        for scan in worst[:_LIST_LIMIT]
    ]

    checks = [check for check in history_service.update_checks(db) if check.image in tracked]
    with_update = [check for check in checks if check.has_update]
    result.updates_available = len(with_update)
    result.updates = [
        ImageUpdate(image=check.image, newest_tag=check.newest_tag, rebuilt=check.update_available)
        for check in with_update[:_LIST_LIMIT]
    ]
    if checks:
        result.last_update_check_at = max(check.checked_at for check in checks)

    host_updates = host_updates_service.latest(db)
    if host_updates is not None:
        result.last_host_update_check_at = host_updates.checked_at
        if host_updates.supported and not host_updates.error:
            result.host_updates = host_updates.upgradable
            result.host_security_updates = host_updates.security
            result.host_reboot_required = host_updates.reboot_required

    return result
