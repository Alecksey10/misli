"""Authentication, registration, elevation, and token lifecycle service."""

from datetime import timedelta
import json
import sqlite3
from typing import Any, Dict, Optional, Tuple
import uuid

from core.config import Settings, get_settings
from core.exceptions import ConflictError, ForbiddenError, NotFoundError, UnauthorizedError
from core.security import (
    generate_raw_token,
    hash_password,
    hash_token,
    utc_now,
    utc_now_iso,
    validate_password,
    validate_username,
    verify_password,
)
from repositories.session_repo import SessionRepository
from repositories.token_repo import TokenRepository
from repositories.user_repo import UserRepository
from schemas.auth import (
    AuthMeResponse,
    AuthTokensListResponse,
    ElevateRequest,
    ElevateResponse,
    ElevateTokensSchema,
    GuestAuthResponse,
    LoginRequest,
    LoginResponse,
    LogoutRequest,
    LogoutResponse,
    RegisterRequest,
    RegisterResponse,
    RevokeTokenResponse,
    TokenInfoSchema,
    TokenIssuedSchema,
    TokenPairSchema,
)
from services.mappers import to_auth_meta, to_public_user

GUEST_SCOPES = ["bootstrap:read", "sessions:submit", "stats:read"]
TEST_SCOPES = ["bootstrap:read", "sessions:submit"]
FULL_SCOPES = ["*"]


class AuthService:
    def __init__(self, db: sqlite3.Connection, settings: Optional[Settings] = None) -> None:
        self._db = db
        self._settings = settings or get_settings()
        self._users = UserRepository(db)
        self._tokens = TokenRepository(db)
        self._sessions = SessionRepository(db)

    def create_guest_user_with_token(self) -> Tuple[Dict[str, Any], str, Dict[str, Any]]:
        user_id = str(uuid.uuid4())
        raw_token = generate_raw_token()
        token_hash = hash_token(raw_token)
        token_id = str(uuid.uuid4())
        username = f"guest_{user_id[:8]}"
        display_name = f"Гость #{user_id[:4]}"
        now = utc_now_iso()

        self._users.create_guest(user_id, username, display_name, now)
        self._tokens.insert_token(
            token_hash=token_hash,
            token_id=token_id,
            pair_id=None,
            user_id=user_id,
            kind="guest",
            scopes=GUEST_SCOPES,
            label=None,
            expires_at=None,
            created_at=now,
        )
        self._db.commit()

        user_row = self._users.get_by_id(user_id)
        auth_row = self._tokens.get_by_hash(token_hash)
        assert user_row is not None and auth_row is not None
        return user_row, raw_token, auth_row

    def create_token_pair(self, user_id: str, label: Optional[str] = None) -> TokenPairSchema:
        pair_id = str(uuid.uuid4())
        now = utc_now()
        now_iso = now.isoformat()

        full_raw = generate_raw_token()
        full_id = str(uuid.uuid4())
        full_exp = (now + timedelta(minutes=self._settings.full_token_ttl_min)).isoformat()

        test_raw = generate_raw_token()
        test_id = str(uuid.uuid4())
        test_exp = (now + timedelta(hours=self._settings.test_token_ttl_hours)).isoformat()

        self._tokens.insert_token(
            token_hash=hash_token(full_raw),
            token_id=full_id,
            pair_id=pair_id,
            user_id=user_id,
            kind="full",
            scopes=FULL_SCOPES,
            label=label,
            expires_at=full_exp,
            created_at=now_iso,
        )
        self._tokens.insert_token(
            token_hash=hash_token(test_raw),
            token_id=test_id,
            pair_id=pair_id,
            user_id=user_id,
            kind="test",
            scopes=TEST_SCOPES,
            label=label,
            expires_at=test_exp,
            created_at=now_iso,
        )
        self._db.commit()

        return TokenPairSchema(
            full=TokenIssuedSchema(token=full_raw, token_id=full_id, expires_at=full_exp, scopes=FULL_SCOPES),
            test=TokenIssuedSchema(token=test_raw, token_id=test_id, expires_at=test_exp, scopes=TEST_SCOPES),
        )

    def register(self, req: RegisterRequest, auth_ctx: Optional[Dict[str, Any]]) -> RegisterResponse:
        uname = validate_username(req.username)
        pwd = validate_password(req.password)
        display_name = req.display_name.strip() if req.display_name else uname

        if self._users.get_by_username(uname):
            raise ConflictError({"code": "username_taken", "message": "Username already exists"})

        pwd_hash = hash_password(pwd)
        now = utc_now_iso()
        upgraded_from_guest = False

        if auth_ctx and auth_ctx["is_guest"] == 1:
            user_id = auth_ctx["id"]
            self._users.upgrade_guest(user_id, uname, display_name, pwd_hash, now)
            self._tokens.revoke_by_hash(auth_ctx["token_hash"], now)
            upgraded_from_guest = True
        else:
            user_id = str(uuid.uuid4())
            self._users.create_registered(user_id, uname, display_name, pwd_hash, now)

        tokens = self.create_token_pair(user_id, label=req.label)
        completed_count = self._sessions.count_completed_for_user(user_id)
        user_row = self._users.get_by_id(user_id)
        assert user_row is not None

        return RegisterResponse(
            user=to_public_user(user_row),
            tokens=tokens,
            upgraded_from_guest=upgraded_from_guest,
            completed_sessions_count=completed_count,
        )

    def login(self, req: LoginRequest) -> LoginResponse:
        uname = validate_username(req.username)
        user = self._users.get_by_username(uname, non_guest_only=True)
        if not user or not verify_password(req.password, user["password_hash"]):
            raise UnauthorizedError(code="invalid_credentials", message="Invalid username or password")

        user_id = user["id"]
        tokens = self.create_token_pair(user_id, label=req.label)
        completed_count = self._sessions.count_completed_for_user(user_id)

        return LoginResponse(
            user=to_public_user(user),
            tokens=tokens,
            completed_sessions_count=completed_count,
        )

    def elevate(self, req: ElevateRequest, auth_ctx: Dict[str, Any]) -> ElevateResponse:
        if auth_ctx["is_guest"] == 1:
            raise ForbiddenError(code="guest_account", message="Register an account to elevate")
        if not verify_password(req.password, auth_ctx["password_hash"]):
            raise UnauthorizedError(code="invalid_credentials", message="Invalid password")

        user_id = auth_ctx["id"]
        pair_id = auth_ctx["pair_id"] or str(uuid.uuid4())
        now = utc_now()
        now_iso = now.isoformat()

        full_raw = generate_raw_token()
        full_id = str(uuid.uuid4())
        full_exp = (now + timedelta(minutes=self._settings.full_token_ttl_min)).isoformat()
        self._tokens.insert_token(
            token_hash=hash_token(full_raw),
            token_id=full_id,
            pair_id=pair_id,
            user_id=user_id,
            kind="full",
            scopes=FULL_SCOPES,
            label=req.label,
            expires_at=full_exp,
            created_at=now_iso,
        )

        test_token_res: Optional[TokenIssuedSchema] = None
        if req.renew_test:
            self._tokens.revoke_by_pair(pair_id, now_iso, kind="test")
            test_raw = generate_raw_token()
            test_id = str(uuid.uuid4())
            test_exp = (now + timedelta(hours=self._settings.test_token_ttl_hours)).isoformat()
            self._tokens.insert_token(
                token_hash=hash_token(test_raw),
                token_id=test_id,
                pair_id=pair_id,
                user_id=user_id,
                kind="test",
                scopes=TEST_SCOPES,
                label=req.label,
                expires_at=test_exp,
                created_at=now_iso,
            )
            test_token_res = TokenIssuedSchema(
                token=test_raw,
                token_id=test_id,
                expires_at=test_exp,
                scopes=TEST_SCOPES,
            )

        self._db.commit()

        return ElevateResponse(
            user=to_public_user(auth_ctx),
            tokens=ElevateTokensSchema(
                full=TokenIssuedSchema(
                    token=full_raw,
                    token_id=full_id,
                    expires_at=full_exp,
                    scopes=FULL_SCOPES,
                ),
                test=test_token_res,
            ),
        )

    def logout(self, req: LogoutRequest, auth_ctx: Dict[str, Any]) -> LogoutResponse:
        now = utc_now_iso()
        revoked_count = 0

        if req.scope == "current":
            revoked_count = self._tokens.revoke_by_hash(auth_ctx["token_hash"], now)
        elif req.scope == "pair":
            if auth_ctx["pair_id"]:
                revoked_count = self._tokens.revoke_by_pair(auth_ctx["pair_id"], now)
            else:
                revoked_count = self._tokens.revoke_by_hash(auth_ctx["token_hash"], now)
        elif req.scope == "all":
            revoked_count = self._tokens.revoke_all_for_user(auth_ctx["id"], now)

        self._db.commit()
        return LogoutResponse(status="ok", revoked_count=revoked_count)

    def list_tokens(self, auth_ctx: Dict[str, Any]) -> AuthTokensListResponse:
        rows = self._tokens.list_active_for_user(auth_ctx["id"], utc_now_iso())
        tokens = [
            TokenInfoSchema(
                id=r["id"],
                pair_id=r["pair_id"],
                kind=r["kind"],
                scopes=json.loads(r["scopes_json"] or "[]"),
                label=r["label"],
                expires_at=r["expires_at"],
                created_at=r["created_at"],
                is_current=(r["token_hash"] == auth_ctx["token_hash"]),
            )
            for r in rows
        ]
        return AuthTokensListResponse(tokens=tokens)

    def revoke_token(self, token_id: str, auth_ctx: Dict[str, Any]) -> RevokeTokenResponse:
        revoked = self._tokens.revoke_by_id_for_user(token_id, auth_ctx["id"], utc_now_iso())
        self._db.commit()
        if revoked == 0:
            raise NotFoundError("Token not found or already revoked")
        return RevokeTokenResponse(status="ok", revoked_id=token_id)

    def create_guest(self) -> GuestAuthResponse:
        user, raw_token, _ = self.create_guest_user_with_token()
        return GuestAuthResponse(
            user_id=user["id"],
            username=user["username"],
            display_name=user["display_name"],
            token=raw_token,
        )

    def me(self, auth_ctx: Dict[str, Any]) -> AuthMeResponse:
        return AuthMeResponse(
            user_id=auth_ctx["id"],
            username=auth_ctx["username"],
            display_name=auth_ctx["display_name"],
            is_guest=bool(auth_ctx["is_guest"]),
            auth=to_auth_meta(auth_ctx),
        )
