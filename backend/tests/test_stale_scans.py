"""Scans remember the image ID they saw, so a rebuilt tag is not shown as scanned."""

from collections.abc import Iterator
from typing import Any

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import Base
from app.models.scan import Scan
from app.services import docker_service, tasks, trivy_service

OLD_ID = "sha256:" + "a" * 64
NEW_ID = "sha256:" + "b" * 64


@pytest.fixture
def db() -> Iterator[Session]:
    engine = create_engine("sqlite://", poolclass=StaticPool)
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    yield session
    session.close()


@pytest.fixture
def local_ids(monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    """image reference -> local image ID; a missing key is an image not present locally."""
    ids: dict[str, str] = {}
    monkeypatch.setattr(docker_service, "local_image_id", lambda image: ids.get(image))
    return ids


@pytest.fixture
def submitted(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    labels: list[str] = []

    def submit(kind: str, label: str, runner: Any, *, trigger: str = "manual") -> None:
        labels.append(label)

    monkeypatch.setattr(tasks.job_service, "submit", submit)
    return labels


def test_scan_stores_the_image_id(
    db: Session, local_ids: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    local_ids["docker-app"] = OLD_ID
    monkeypatch.setattr(
        trivy_service,
        "scan_image",
        lambda image: trivy_service.ScanResult(counts={"critical": 1, "high": 2}),
    )

    scan = tasks._store_scan(db, "docker-app")

    assert (scan.image_id, scan.critical, scan.high) == (OLD_ID, 1, 2)


def test_failed_scan_keeps_the_image_id(
    db: Session, local_ids: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    local_ids["docker-app"] = OLD_ID

    def fail(image: str) -> None:
        raise trivy_service.TrivyError("boom")

    monkeypatch.setattr(trivy_service, "scan_image", fail)

    scan = tasks._store_scan(db, "docker-app")

    assert (scan.image_id, scan.error) == (OLD_ID, "boom")


def test_docker_down_scans_without_an_id(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    def down(image: str) -> None:
        raise docker_service.DockerUnavailable("no socket")

    monkeypatch.setattr(docker_service, "local_image_id", down)
    monkeypatch.setattr(
        trivy_service, "scan_image", lambda image: trivy_service.ScanResult(counts={})
    )

    assert tasks._store_scan(db, "nginx:latest").image_id is None


def test_queues_only_images_whose_scan_is_stale(
    db: Session, local_ids: dict[str, str], submitted: list[str]
) -> None:
    db.add_all(
        [
            Scan(image="rebuilt", image_id=OLD_ID),
            Scan(image="same", image_id=OLD_ID),
            Scan(image="legacy", image_id=None),
            Scan(image="remote-only", image_id=OLD_ID),
        ]
    )
    db.commit()
    local_ids.update(rebuilt=NEW_ID, same=OLD_ID, legacy=OLD_ID, unscanned=OLD_ID)

    queued = tasks.queue_stale_scans(
        db, ["rebuilt", "same", "legacy", "unscanned", "remote-only"]
    )

    assert queued == ["rebuilt", "legacy", "unscanned"]
    # Labelled like a manual scan, so the lists show the badge as pending.
    assert submitted == ["Scan rebuilt", "Scan legacy", "Scan unscanned"]


def test_newest_scan_decides(
    db: Session, local_ids: dict[str, str], submitted: list[str]
) -> None:
    db.add_all([Scan(image="app", image_id=OLD_ID), Scan(image="app", image_id=NEW_ID)])
    db.commit()
    local_ids["app"] = NEW_ID

    assert tasks.queue_stale_scans(db, ["app"]) == []
