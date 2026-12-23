"""Which images DryDock tracks, and where they come from.

The Compose files name images in `image:`; built services get a name Compose
picks, so those are read from their containers.
"""

from __future__ import annotations

import logging
from pathlib import Path

from app.schemas.project import Project
from app.services import docker_service, git_service, repo_service

logger = logging.getLogger(__name__)


def projects_at(compose_path: Path) -> list[Project]:
    """The discovered projects of one Compose file."""
    return [
        project
        for project in repo_service.discover_projects()
        if Path(project.compose_path) == compose_path
    ]


def git_images(compose_path: Path | None = None) -> dict[str, git_service.GitSource]:
    """Images built from a git repo, with that repo, optionally for one Compose file.

    A service without `image:` gets a name Compose picks, so it is read from the
    service's containers.
    """
    projects = (
        repo_service.discover_projects() if compose_path is None else projects_at(compose_path)
    )
    projects = repo_service.attach_containers(projects)
    sources: dict[str, git_service.GitSource] = {}
    for project in projects:
        for service in project.services:
            source = git_service.parse_build(service.git_source)
            if source is None:
                continue
            if service.image:
                sources[service.image] = source
                continue
            for container in project.containers:
                if container.compose_service == service.name:
                    sources[container.image] = source
    return sources


def stack_images(compose_path: Path) -> list[str]:
    """The images one Compose file names in `image:`."""
    images = {
        service.image
        for project in projects_at(compose_path)
        for service in project.services
        if service.image
    }
    return sorted(images)


def project_images(compose_path: Path) -> list[str]:
    """The images the containers of one Compose file run, built ones included."""
    return sorted(
        {
            container.image
            for project in repo_service.attach_containers(projects_at(compose_path))
            for container in project.containers
            if container.image and container.state == "running"
        }
    )


def all_known_images() -> list[str]:
    """Every image worth tracking: in use by a container, or named in a Compose file."""
    images = set(repo_service.referenced_images())
    try:
        images.update(docker_service.running_images())
    except docker_service.DockerUnavailable as exc:
        logger.warning("Could not list running images: %s", exc)
    return sorted(images)
