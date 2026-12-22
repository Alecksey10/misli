"""Apps catalog schemas."""

from typing import Any, Dict, List

from pydantic import BaseModel


class AppModeSchema(BaseModel):
    mode_id: str
    title: str


class AppManifestSchema(BaseModel):
    app_id: str
    title: str
    version: str
    category: str
    category_title: str
    description: str
    modes: List[AppModeSchema]
    default_config: Dict[str, Any]


class AppsListResponse(BaseModel):
    apps: List[AppManifestSchema]
