"""Bootstrap endpoint response schemas."""

from typing import List, Union

from pydantic import BaseModel

from schemas.apps import AppManifestSchema
from schemas.common import AuthMetaSchema, UserPublicSchema


class BootstrapExistingResponse(BaseModel):
    user: UserPublicSchema
    apps: List[AppManifestSchema]
    completed_sessions_count: int
    auth: AuthMetaSchema
    token_created: bool = False


class BootstrapCreatedResponse(BootstrapExistingResponse):
    token_created: bool = True
    token: str


BootstrapResponse = Union[BootstrapCreatedResponse, BootstrapExistingResponse]
