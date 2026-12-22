"""Authentication and token management schemas."""

from typing import List, Optional

from pydantic import BaseModel

from schemas.common import AuthMetaSchema, UserPublicSchema


class RegisterRequest(BaseModel):
    username: str
    password: str
    display_name: Optional[str] = None
    label: Optional[str] = None


class LoginRequest(BaseModel):
    username: str
    password: str
    label: Optional[str] = None


class ElevateRequest(BaseModel):
    password: str
    renew_test: bool = False
    label: Optional[str] = None


class LogoutRequest(BaseModel):
    scope: str = "pair"


class TokenIssuedSchema(BaseModel):
    token: str
    token_id: str
    expires_at: str
    scopes: List[str]


class TokenPairSchema(BaseModel):
    full: TokenIssuedSchema
    test: TokenIssuedSchema


class ElevateTokensSchema(BaseModel):
    full: TokenIssuedSchema
    test: Optional[TokenIssuedSchema] = None


class RegisterResponse(BaseModel):
    user: UserPublicSchema
    tokens: TokenPairSchema
    upgraded_from_guest: bool
    completed_sessions_count: int


class LoginResponse(BaseModel):
    user: UserPublicSchema
    tokens: TokenPairSchema
    completed_sessions_count: int


class ElevateResponse(BaseModel):
    user: UserPublicSchema
    tokens: ElevateTokensSchema


class LogoutResponse(BaseModel):
    status: str = "ok"
    revoked_count: int


class TokenInfoSchema(BaseModel):
    id: str
    pair_id: Optional[str] = None
    kind: str
    scopes: List[str]
    label: Optional[str] = None
    expires_at: Optional[str] = None
    created_at: str
    is_current: bool


class AuthTokensListResponse(BaseModel):
    tokens: List[TokenInfoSchema]


class RevokeTokenResponse(BaseModel):
    status: str = "ok"
    revoked_id: str


class GuestAuthResponse(BaseModel):
    user_id: str
    username: str
    display_name: str
    token: str


class AuthMeResponse(BaseModel):
    user_id: str
    username: str
    display_name: str
    is_guest: bool
    auth: AuthMetaSchema
