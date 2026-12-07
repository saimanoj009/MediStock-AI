from datetime import datetime, timedelta, timezone
from fastapi.testclient import TestClient
import jwt
import pytest
from pydantic import ValidationError
from sqlalchemy import create_engine, inspect, text

from app.auth import _get_jwt_secret, hash_password, verify_password
from app.bootstrap import bootstrap_admin
from app.config import Settings, settings
from app.database import ensure_schema_upgrades
from app.main import SlidingWindowRateLimiter, app, login_limiter
from app.models import User, UserSession


def _csrf_headers(client):
    csrf = client.cookies.get(settings.csrf_cookie_name)
    return {"X-CSRF-Token": csrf} if csrf else {}


def test_argon2id_hashing_and_verification():
    hashed = hash_password("ClinicalPass!2026")
    assert hashed.startswith("$argon2id$")
    assert verify_password("ClinicalPass!2026", hashed) is True
    assert verify_password("WrongPassword", hashed) is False


def test_one_time_bootstrap_admin_is_idempotent(isolated_db):
    db, *_ = isolated_db
    created_first = bootstrap_admin(db, "admin@medistock.health", "StrongAdmin!2026", "Chief Admin")
    assert created_first is True

    created_second = bootstrap_admin(db, "other@medistock.health", "AnotherPass!2026", "Second Admin")
    assert created_second is False
    assert db.query(User).filter(User.role == "admin").count() == 1


def test_public_registration_is_disabled(client):
    res = client.post(
        "/api/auth/register",
        json={"full_name": "Attacker", "email": "a@b.com", "password": "Password123!"},
    )
    assert res.status_code in (404, 405)


def test_login_logout_csrf_and_session_revocation(client, isolated_db):
    db, *_ = isolated_db
    bootstrap_admin(db, "admin@medistock.health", "AdminPass!2026", "Network Admin")

    # Unauthenticated /api/auth/me returns 401
    assert client.get("/api/auth/me").status_code == 401

    # Invalid password returns generic 401
    bad = client.post(
        "/api/auth/login",
        json={"email": "admin@medistock.health", "password": "WrongPassword"},
    )
    assert bad.status_code == 401
    assert bad.json()["detail"] == "Invalid email or password."

    # Valid login sets HttpOnly session cookie and CSRF cookie
    ok = client.post(
        "/api/auth/login",
        json={"email": "admin@medistock.health", "password": "AdminPass!2026"},
    )
    assert ok.status_code == 200
    body = ok.json()
    assert body["authenticated"] is True
    assert body["user"]["email"] == "admin@medistock.health"
    assert body["user"]["role"] == "admin"
    assert "password_hash" not in body["user"]
    assert settings.session_cookie_name in client.cookies
    assert settings.csrf_cookie_name in client.cookies

    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["email"] == "admin@medistock.health"

    # Logout without CSRF header is blocked (403) when using cookie auth
    assert client.post("/api/auth/logout").status_code == 403

    # Logout with CSRF header revokes session server-side
    saved_session_cookie = client.cookies.get(settings.session_cookie_name)
    out = client.post("/api/auth/logout", headers=_csrf_headers(client))
    assert out.status_code == 200
    assert out.json()["logged_out"] is True

    # Replaying revoked token is rejected
    client.cookies.set(settings.session_cookie_name, saved_session_cookie)
    assert client.get("/api/auth/me").status_code == 401


def test_expired_and_invalid_tokens_rejected(client, isolated_db):
    db, *_ = isolated_db
    bootstrap_admin(db, "admin@medistock.health", "AdminPass!2026", "Network Admin")
    user = db.query(User).filter(User.email == "admin@medistock.health").first()

    expired_jwt = jwt.encode(
        {
            "sub": str(user.id),
            "role": user.role,
            "jti": "expired-jti",
            "exp": int((datetime.now(timezone.utc) - timedelta(minutes=5)).timestamp()),
        },
        _get_jwt_secret(),
        algorithm=settings.jwt_algorithm,
    )
    assert (
        client.get("/api/auth/me", headers={"Authorization": f"Bearer {expired_jwt}"}).status_code
        == 401
    )
    assert (
        client.get("/api/auth/me", headers={"Authorization": "Bearer not-a-valid-jwt"}).status_code
        == 401
    )


def test_admin_user_management_and_inactive_account_protection(client, isolated_db):
    db, *_ = isolated_db
    bootstrap_admin(db, "admin@medistock.health", "AdminPass!2026", "Network Admin")

    client.post(
        "/api/auth/login",
        json={"email": "admin@medistock.health", "password": "AdminPass!2026"},
    )

    # Create Hospital Manager assigned to facility 1
    mgr_res = client.post(
        "/api/admin/users",
        headers=_csrf_headers(client),
        json={
            "full_name": "Dr. Priya Nair",
            "email": "manager@medistock.health",
            "password": "ManagerPass!2026",
            "role": "manager",
            "facility_id": 1,
        },
    )
    assert mgr_res.status_code == 201
    mgr_data = mgr_res.json()
    assert mgr_data["role"] == "manager"
    assert mgr_data["facility_id"] == 1
    assert "password_hash" not in mgr_data

    # Duplicate email returns 409
    dup_res = client.post(
        "/api/admin/users",
        headers=_csrf_headers(client),
        json={
            "full_name": "Duplicate",
            "email": "manager@medistock.health",
            "password": "ManagerPass!2026",
            "role": "staff",
            "facility_id": 1,
        },
    )
    assert dup_res.status_code == 409

    # List users
    list_res = client.get("/api/admin/users")
    assert list_res.status_code == 200
    assert len(list_res.json()) == 2

    # Deactivate manager
    deact = client.patch(
        f"/api/admin/users/{mgr_data['id']}",
        headers=_csrf_headers(client),
        json={"is_active": False},
    )
    assert deact.status_code == 200
    assert deact.json()["is_active"] is False

    # Logout admin and verify deactivated manager cannot log in
    client.post("/api/auth/logout", headers=_csrf_headers(client))
    blocked = client.post(
        "/api/auth/login",
        json={"email": "manager@medistock.health", "password": "ManagerPass!2026"},
    )
    assert blocked.status_code == 403


def test_non_admin_cannot_access_admin_endpoints(client, isolated_db):
    db, *_ = isolated_db
    bootstrap_admin(db, "admin@medistock.health", "AdminPass!2026", "Network Admin")
    staff = User(
        full_name="Pharmacy Staff",
        email="staff@medistock.health",
        password_hash=hash_password("StaffPass!2026"),
        role="staff",
        facility_id=1,
        is_active=True,
    )
    db.add(staff)
    db.commit()

    client.post(
        "/api/auth/login",
        json={"email": "staff@medistock.health", "password": "StaffPass!2026"},
    )
    assert client.get("/api/admin/users").status_code == 403
    assert (
        client.post(
            "/api/admin/users",
            headers=_csrf_headers(client),
            json={
                "full_name": "Blocked",
                "email": "blocked@medistock.health",
                "password": "Password123!",
                "role": "staff",
                "facility_id": 1,
            },
        ).status_code
        == 403
    )


def test_login_rate_limiting(client, isolated_db, monkeypatch):
    db, *_ = isolated_db
    bootstrap_admin(db, "admin@medistock.health", "AdminPass!2026", "Network Admin")
    monkeypatch.setattr(login_limiter, "max_requests", 2)
    login_limiter.reset()

    assert (
        client.post("/api/auth/login", json={"email": "admin@medistock.health", "password": "bad"}).status_code
        == 401
    )
    assert (
        client.post("/api/auth/login", json={"email": "admin@medistock.health", "password": "bad"}).status_code
        == 401
    )
    assert (
        client.post("/api/auth/login", json={"email": "admin@medistock.health", "password": "bad"}).status_code
        == 429
    )


def test_safe_schema_upgrade_preserves_existing_transfer_proposals(tmp_path):
    db_file = tmp_path / "legacy.db"
    legacy_engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    with legacy_engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE transfer_proposals ("
                "id INTEGER PRIMARY KEY, proposal_key VARCHAR(80), quantity INTEGER)"
            )
        )
        conn.execute(
            text("INSERT INTO transfer_proposals (id, proposal_key, quantity) VALUES (1, 'p-1', 42)")
        )

    ensure_schema_upgrades(legacy_engine)
    cols = {c["name"] for c in inspect(legacy_engine).get_columns("transfer_proposals")}
    assert "reviewer_user_id" in cols
    with legacy_engine.connect() as conn:
        row = conn.execute(text("SELECT proposal_key, quantity FROM transfer_proposals WHERE id=1")).first()
        assert row == ("p-1", 42)
    legacy_engine.dispose()


def test_cookie_samesite_none_requires_secure_and_rate_limiter_prunes():
    with pytest.raises(ValidationError):
        Settings(cookie_samesite="none", cookie_secure=False)

    valid = Settings(cookie_samesite="none", cookie_secure=True)
    assert valid.cookie_samesite == "none"

    limiter = SlidingWindowRateLimiter(max_requests=2, window_seconds=1)
    limiter.check("ip-old")
    limiter._hits["ip-old"][0] -= 5.0
    limiter.check("ip-new")
    assert "ip-old" not in limiter._hits


def test_immediate_session_invalidation_after_admin_deactivation(client, isolated_db):
    db, *_ = isolated_db
    bootstrap_admin(db, "admin@medistock.health", "AdminPass!2026", "Network Admin")
    mgr = User(
        full_name="Active Manager",
        email="active.mgr@medistock.health",
        password_hash=hash_password("ManagerPass!2026"),
        role="manager",
        facility_id=1,
        is_active=True,
    )
    db.add(mgr)
    db.commit()
    db.refresh(mgr)

    with TestClient(app) as mgr_client:
        assert (
            mgr_client.post(
                "/api/auth/login",
                json={"email": "active.mgr@medistock.health", "password": "ManagerPass!2026"},
            ).status_code
            == 200
        )
        assert mgr_client.get("/api/summary").status_code == 200

        # Admin logs in on primary client and deactivates manager
        client.post(
            "/api/auth/login",
            json={"email": "admin@medistock.health", "password": "AdminPass!2026"},
        )
        deact = client.patch(
            f"/api/admin/users/{mgr.id}",
            headers=_csrf_headers(client),
            json={"is_active": False},
        )
        assert deact.status_code == 200

        # Manager's existing session is immediately invalid
        assert mgr_client.get("/api/auth/me").status_code == 401
        assert mgr_client.get("/api/summary").status_code == 401


def test_csrf_enforced_on_transfer_decision_and_admin_user_creation(client, isolated_db):
    db, *_ = isolated_db
    bootstrap_admin(db, "admin@medistock.health", "AdminPass!2026", "Network Admin")
    client.post(
        "/api/auth/login",
        json={"email": "admin@medistock.health", "password": "AdminPass!2026"},
    )

    assert (
        client.post(
            "/api/admin/users",
            json={
                "full_name": "No CSRF",
                "email": "nocsrf@medistock.health",
                "password": "Password123!",
                "role": "staff",
                "facility_id": 1,
            },
        ).status_code
        == 403
    )

    proposals = client.get("/api/redistribution").json()
    assert len(proposals) > 0
    assert (
        client.post(
            f"/api/transfers/{proposals[0]['id']}/decision",
            json={"decision": "approve"},
        ).status_code
        == 403
    )


def test_admin_self_deactivation_demotion_and_like_wildcard_escaping(client, isolated_db):
    db, *_ = isolated_db
    bootstrap_admin(db, "admin@medistock.health", "AdminPass!2026", "Network Admin")
    admin_user = db.query(User).filter(User.email == "admin@medistock.health").first()

    client.post(
        "/api/auth/login",
        json={"email": "admin@medistock.health", "password": "AdminPass!2026"},
    )
    headers = _csrf_headers(client)

    assert (
        client.patch(
            f"/api/admin/users/{admin_user.id}",
            headers=headers,
            json={"is_active": False},
        ).status_code
        == 400
    )
    assert (
        client.patch(
            f"/api/admin/users/{admin_user.id}",
            headers=headers,
            json={"role": "staff", "facility_id": 1},
        ).status_code
        == 400
    )

    # Escaped '%' wildcard must not match all users
    wildcard_res = client.get("/api/admin/users?q=%25")
    assert wildcard_res.status_code == 200
    assert wildcard_res.json() == []


def test_vercel_runtime_rejects_sqlite_and_normalizes_postgres(monkeypatch):
    monkeypatch.setenv("VERCEL", "1")
    with pytest.raises(ValidationError):
        Settings(database_url="sqlite:///./medistock.db", jwt_secret_key="x" * 32)

    with pytest.raises(ValidationError):
        Settings(database_url="postgres://user:pass@host:5432/medistock", jwt_secret_key="short")

    pg = Settings(database_url="postgres://user:pass@host:5432/medistock", jwt_secret_key="x" * 32)
    assert pg.database_url == "postgresql+psycopg://user:pass@host:5432/medistock"
    assert pg.cookie_secure is True


def test_https_cors_origin_enables_cookie_secure_and_production_requires_jwt_secret(monkeypatch):
    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.delenv("VERCEL_ENV", raising=False)
    monkeypatch.delenv("COOKIE_SECURE", raising=False)

    https_cfg = Settings(cors_origins="https://app.example.org")
    assert https_cfg.cookie_secure is True

    monkeypatch.setenv("ENVIRONMENT", "production")
    with pytest.raises(ValidationError):
        Settings(jwt_secret_key="")
    prod_cfg = Settings(jwt_secret_key="p" * 32)
    assert prod_cfg.cookie_secure is True
