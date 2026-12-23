from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.schemas.dashboard import DashboardStats, HostUsage
from app.services import dashboard_service, host_service

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


@router.get("", response_model=DashboardStats)
def dashboard(db: Session = Depends(get_db)) -> DashboardStats:
    return dashboard_service.stats(db)


@router.get("/host", response_model=HostUsage)
def host_usage() -> HostUsage:
    """Live CPU, memory and temperature; the dashboard polls this on its own."""
    return host_service.usage()
