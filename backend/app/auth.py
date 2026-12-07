from datetime import datetime, timedelta, timezone
import logging
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import Depends, HTTPException, Request, Response
import jwt
from sqlalchemy.orm import Session, joinedload

from .config import settings
from .database import get_db
from .models import User, UserSession
from .schemas import UserOut

logger = logging.getLogger("medistock.auth")

_password_hasher = PasswordHasher()
_EPHEMERAL_SECRET: str | None = None


def _get_jwt_secret() -> str:
    global _EPHEMERAL_SECRET
    configured = settings.jwt_secret_key.strip()
    if configured:
        return configured
    if _EPHEMERAL_SECRET is None:
        _EPHEMERAL_SECRET = secrets.token_urlsafe(48)
        logger.warning(
            "jwt_secret_ephemeral_generated msg='JWT_SECRET_KEY not set; using ephemeral secret for this process.'"
        )
    return _EPHEMERAL_SECRET


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def hash_password(plain_password: str) -> str:
    """Hash a plaintext password using Argon2id."""
    return _password_hasher.hash(plain_password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    """Verify a plaintext password against an Argon2id hash."""
    try:
        return _password_hasher.verify(password_hash, plain_password)
    except (VerifyMismatchError, InvalidHashError):
        return False


def serialize_user(user: User) -> dict:
    """Serialize a User ORM object without exposing sensitive fields."""
    return UserOut(
        id=user.id,
        full_name=user.full_name,
        email=user.email,
        role=user.role,
        facility_id=user.facility_id,
        facility_name=user.facility.name if user.facility else None,
        is_active=user.is_active,
        created_at=_as_utc(user.created_at),
        last_login_at=_as_utc(user.last_login_at) if user.last_login_at else None,
    ).model_dump(mode="json")


def create_session_token(user: User, db: Session) -> tuple[str, str, datetime]:
    """Create a persistent server-side UserSession and return (jwt, jti, expires_at)."""
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(minutes=settings.access_token_expire_minutes)
    jti = secrets.token_hex(16)

    session_row = UserSession(
        jti=jti,
        user_id=user.id,
        expires_at=expires_at,
    )
    db.add(session_row)
    user.last_login_at = now
    db.commit()

    payload = {
        "sub": str(user.id),
        "role": user.role,
        "jti": jti,
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
    }
    token = jwt.encode(payload, _get_jwt_secret(), algorithm=settings.jwt_algorithm)
    return token, jti, expires_at


def revoke_session(jti: str, db: Session) -> None:
    """Revoke an active session by its JTI."""
    row = db.query(UserSession).filter(UserSession.jti == jti).first()
    if row and row.revoked_at is None:
        row.revoked_at = datetime.now(timezone.utc)
        db.commit()


def set_auth_cookies(response: Response, token: str, csrf_token: str) -> None:
    max_age = settings.access_token_expire_minutes * 60
    response.set_cookie(
        key=settings.session_cookie_name,
        value=token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        max_age=max_age,
        path="/",
    )
    response.set_cookie(
        key=settings.csrf_cookie_name,
        value=csrf_token,
        httponly=False,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        max_age=max_age,
        path="/",
    )


def clear_auth_cookies(response: Response) -> None:
    response.delete_cookie(key=settings.session_cookie_name, path="/")
    response.delete_cookie(key=settings.csrf_cookie_name, path="/")


def _extract_token(request: Request) -> tuple[str | None, bool]:
    """Return (token, used_cookie_auth)."""
    auth_header = request.headers.get("Authorization")
    if auth_header and auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip(), False
    cookie_token = request.cookies.get(settings.session_cookie_name)
    if cookie_token:
        return cookie_token.strip(), True
    return None, False


def _verify_csrf_for_cookie(request: Request) -> None:
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        cookie_csrf = request.cookies.get(settings.csrf_cookie_name)
        header_csrf = request.headers.get("X-CSRF-Token")
        if (
            not cookie_csrf
            or not header_csrf
            or not secrets.compare_digest(cookie_csrf, header_csrf)
        ):
            logger.warning("csrf_validation_failed path=%s", request.url.path)
            raise HTTPException(status_code=403, detail="CSRF token missing or invalid.")


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    """Validate JWT signature, expiry, server-side session revocation, and user status."""
    token, used_cookie = _extract_token(request)
    if not token:
        raise HTTPException(
            status_code=401,
            detail="Authentication required.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if used_cookie:
        _verify_csrf_for_cookie(request)

    try:
        payload = jwt.decode(
            token,
            _get_jwt_secret(),
            algorithms=[settings.jwt_algorithm],
        )
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again.")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid authentication token.")

    sub = payload.get("sub")
    jti = payload.get("jti")
    if not sub or not jti:
        raise HTTPException(status_code=401, detail="Invalid authentication token.")

    session_row = (
        db.query(UserSession)
        .options(joinedload(UserSession.user).joinedload(User.facility))
        .filter(UserSession.jti == jti)
        .first()
    )
    now = datetime.now(timezone.utc)
    if (
        session_row is None
        or session_row.revoked_at is not None
        or _as_utc(session_row.expires_at) <= now
    ):
        raise HTTPException(status_code=401, detail="Session is invalid or has been revoked.")

    try:
        user_id = int(sub)
    except ValueError:
        raise HTTPException(status_code=401, detail="Invalid authentication token.")

    user = session_row.user
    if user is None or user.id != user_id:
        raise HTTPException(status_code=401, detail="User account not found.")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="Account is deactivated.")

    request.state.session_jti = jti
    return user


def require_roles(*allowed_roles: str):
    """Dependency factory enforcing role-based access control."""

    def _guard(current_user: User = Depends(get_current_user)) -> User:
        if current_user.role not in allowed_roles:
            logger.warning(
                "rbac_denied user_id=%d role=%s required=%s",
                current_user.id,
                current_user.role,
                allowed_roles,
            )
            raise HTTPException(
                status_code=403,
                detail="You do not have permission to perform this action.",
            )
        return current_user

    return _guard


def resolve_facility_scope(
    current_user: User,
    requested_facility_id: int | None = None,
) -> int | None:
    """Enforce facility-level isolation based on the authenticated user's role.

    - Admins have network-wide access (`None` or any requested `facility_id`).
    - Managers and Staff are strictly restricted to their assigned `facility_id`.
    """
    if current_user.role == "admin":
        return requested_facility_id

    if current_user.facility_id is None:
        logger.warning("facility_unassigned user_id=%d role=%s", current_user.id, current_user.role)
        raise HTTPException(
            status_code=403,
            detail="Your account is not assigned to a healthcare facility.",
        )

    if requested_facility_id is not None and requested_facility_id != current_user.facility_id:
        logger.warning(
            "facility_access_denied user_id=%d role=%s assigned=%d requested=%d",
            current_user.id,
            current_user.role,
            current_user.facility_id,
            requested_facility_id,
        )
        raise HTTPException(
            status_code=403,
            detail="Access denied for the requested facility.",
        )

    return current_user.facility_id
