from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.services import icon_service, proxy_service, settings_service

router = APIRouter(prefix="/api/icons", tags=["icons"])

# The browser keeps an icon a day. A fetched SVG may hold scripts: an <img> never
# runs them, and this policy stops them when the URL is opened on its own.
_HEADERS = {
    "Cache-Control": "private, max-age=86400",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    "X-Content-Type-Options": "nosniff",
}


@router.get("", response_class=FileResponse)
def get_icon(
    image: str = Query(default="", max_length=500),
    icon: str = Query(default="", max_length=500),
    host: str = Query(default="", max_length=253),
    db: Session = Depends(get_db),
) -> FileResponse:
    """The icon of an app, looked up and cached on first use. 404: no icon, show a letter."""
    config = settings_service.get_all(db)
    if not config["app_icons_enabled"]:
        raise HTTPException(status_code=404, detail="App icons are off")
    if host:
        try:
            host = proxy_service.full_host(host, config["proxy_domain"])
        except proxy_service.ProxyError:
            host = ""
    found = icon_service.resolve(icon=icon, image=image, host=host)
    if found is None:
        # Cached too, so a page of icon-less rows does not ask again on every visit.
        raise HTTPException(
            status_code=404, detail="No icon", headers={"Cache-Control": "private, max-age=3600"}
        )
    path, media_type = found
    return FileResponse(path, media_type=media_type, headers=_HEADERS)
