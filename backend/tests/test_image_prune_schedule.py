"""The weekly image prune: settings bounds and its scheduler entry."""

from __future__ import annotations

import contextlib
from collections.abc import Iterator
from typing import Any

import pytest
from apscheduler.schedulers.background import BackgroundScheduler
from fastapi.testclient import TestClient

from app.services import scheduler_service, settings_service


@pytest.fixture
def scheduler(monkeypatch: pytest.MonkeyPatch) -> Iterator[dict[str, Any]]:
    """A paused scheduler reading settings from a dict instead of the database."""
    config = dict(settings_service.DEFAULTS)
    monkeypatch.setattr(scheduler_service, "SessionLocal", contextlib.nullcontext)
    monkeypatch.setattr(settings_service, "get_all", lambda _db: dict(config))
    instance = BackgroundScheduler()
    instance.start(paused=True)
    monkeypatch.setattr(scheduler_service, "_scheduler", instance)
    try:
        yield config
    finally:
        instance.shutdown(wait=False)


def test_image_prune_is_off_by_default(scheduler: dict[str, Any]) -> None:
    scheduler_service.reconfigure()
    assert scheduler_service.next_run_times()[scheduler_service.IMAGE_PRUNE_JOB_ID] is None


def test_image_prune_runs_on_the_chosen_day_and_hour(scheduler: dict[str, Any]) -> None:
    scheduler.update(image_prune_enabled=True, image_prune_day=2, image_prune_hour=5)
    scheduler_service.reconfigure()
    next_run = scheduler_service.next_run_times()[scheduler_service.IMAGE_PRUNE_JOB_ID]
    assert next_run is not None
    assert (next_run.weekday(), next_run.hour, next_run.minute) == (2, 5, 0)


def test_turning_image_prune_off_removes_the_schedule(scheduler: dict[str, Any]) -> None:
    scheduler["image_prune_enabled"] = True
    scheduler_service.reconfigure()
    scheduler["image_prune_enabled"] = False
    scheduler_service.reconfigure()
    assert scheduler_service.next_run_times()[scheduler_service.IMAGE_PRUNE_JOB_ID] is None


@pytest.mark.parametrize(
    "patch", [{"image_prune_day": 7}, {"image_prune_day": -1}, {"image_prune_hour": 24}]
)
def test_image_prune_settings_are_bounded(client: TestClient, patch: dict[str, int]) -> None:
    assert client.put("/api/settings", json=patch).status_code == 422
