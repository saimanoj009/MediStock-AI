from app.auth import hash_password
from app.config import settings
from app.models import User


def _seed_role_users(db):
    admin = User(
        full_name="Network Admin",
        email="admin@medistock.health",
        password_hash=hash_password("AdminPass!2026"),
        role="admin",
        facility_id=None,
        is_active=True,
    )
    manager_f1 = User(
        full_name="Manager Facility 1",
        email="mgr1@medistock.health",
        password_hash=hash_password("ManagerPass!2026"),
        role="manager",
        facility_id=1,
        is_active=True,
    )
    staff_f1 = User(
        full_name="Staff Facility 1",
        email="staff1@medistock.health",
        password_hash=hash_password("StaffPass!2026"),
        role="staff",
        facility_id=1,
        is_active=True,
    )
    db.add_all([admin, manager_f1, staff_f1])
    db.commit()


def _login(client, email, password):
    res = client.post("/api/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200
    return {"X-CSRF-Token": client.cookies.get(settings.csrf_cookie_name)}


def test_unauthenticated_access_blocked_on_all_business_endpoints(client):
    assert client.get("/api/health").status_code == 200

    for path in (
        "/api/summary",
        "/api/facilities",
        "/api/medicines",
        "/api/inventory",
        "/api/stockout-risks",
        "/api/expiry-risks",
        "/api/redistribution",
        "/api/procurement",
        "/api/trends",
        "/api/assistant/insights",
        "/api/admin/users",
    ):
        assert client.get(path).status_code == 401, f"Expected 401 for GET {path}"

    assert client.post("/api/simulate", json={"demand_multiplier": 1.2}).status_code == 401
    assert (
        client.post(
            "/api/transfers/proposal-1-2-1/decision",
            json={"decision": "approve"},
        ).status_code
        == 401
    )


def test_admin_has_network_wide_access(client, isolated_db):
    db, *_ = isolated_db
    _seed_role_users(db)
    _login(client, "admin@medistock.health", "AdminPass!2026")

    assert len(client.get("/api/facilities").json()) == 5
    assert client.get("/api/summary").json()["facility_count"] == 5
    inv = client.get("/api/inventory").json()
    assert len({r["facility_id"] for r in inv}) == 5
    assert client.get("/api/trends?facility_id=2").status_code == 200


def test_manager_facility_isolation_across_queries_and_payloads(client, isolated_db):
    db, *_ = isolated_db
    _seed_role_users(db)
    headers = _login(client, "mgr1@medistock.health", "ManagerPass!2026")

    # Assigned facility 1 data only
    facs = client.get("/api/facilities").json()
    assert len(facs) == 1
    assert facs[0]["id"] == 1

    assert client.get("/api/summary").json()["facility_count"] == 1
    assert all(r["facility_id"] == 1 for r in client.get("/api/inventory").json())
    assert all(r["facility_id"] == 1 for r in client.get("/api/stockout-risks").json())
    assert all(r["facility_id"] == 1 for r in client.get("/api/expiry-risks").json())
    assert all(r["facility_id"] == 1 for r in client.get("/api/procurement").json())
    assert all(
        p["donor_id"] == 1 or p["receiver_id"] == 1
        for p in client.get("/api/redistribution").json()
    )
    assert client.get("/api/trends").json()["facility_id"] == 1

    # Simulation without facility_id automatically scopes to facility 1
    sim_default = client.post("/api/simulate", headers=headers, json={"demand_multiplier": 1.5})
    assert sim_default.status_code == 200
    assert sim_default.json()["scenario"]["facility_id"] == 1
    assert all(r["facility_id"] == 1 for r in sim_default.json()["risks"])

    # Cross-facility manipulation via query params or payload returns 403
    for path in (
        "/api/summary?facility_id=2",
        "/api/inventory?facility_id=2",
        "/api/stockout-risks?facility_id=2",
        "/api/expiry-risks?facility_id=2",
        "/api/redistribution?facility_id=2",
        "/api/procurement?facility_id=2",
        "/api/trends?facility_id=2",
        "/api/assistant/insights?facility_id=2",
    ):
        assert client.get(path).status_code == 403, f"Expected 403 for {path}"

    sim_cross = client.post(
        "/api/simulate",
        headers=headers,
        json={"demand_multiplier": 1.5, "facility_id": 2},
    )
    assert sim_cross.status_code == 403


def test_manager_transfer_authority_and_cross_facility_proposal_denial(client, isolated_db):
    db, *_ = isolated_db
    _seed_role_users(db)

    # Admin loads all proposals to find one involving facility 1 and one NOT involving facility 1
    _login(client, "admin@medistock.health", "AdminPass!2026")
    all_proposals = client.get("/api/redistribution").json()
    own_prop = next(p for p in all_proposals if p["donor_id"] == 1 or p["receiver_id"] == 1)
    other_prop = next(
        (p for p in all_proposals if p["donor_id"] != 1 and p["receiver_id"] != 1),
        None,
    )

    # Manager for facility 1 logs in
    mgr_headers = _login(client, "mgr1@medistock.health", "ManagerPass!2026")

    # Manager can approve proposal involving their facility
    ok = client.post(
        f"/api/transfers/{own_prop['id']}/decision",
        headers=mgr_headers,
        json={"decision": "approve"},
    )
    assert ok.status_code == 200
    assert ok.json()["reviewer"] == "Manager Facility 1"

    # Manager receives 404 (not leaked) when attempting to decide a proposal between other facilities
    if other_prop is not None:
        denied = client.post(
            f"/api/transfers/{other_prop['id']}/decision",
            headers=mgr_headers,
            json={"decision": "approve"},
        )
        assert denied.status_code == 404


def test_staff_read_only_and_facility_isolation(client, isolated_db):
    db, *_ = isolated_db
    _seed_role_users(db)
    staff_headers = _login(client, "staff1@medistock.health", "StaffPass!2026")

    # Staff can read assigned facility data
    assert client.get("/api/summary").status_code == 200
    assert all(r["facility_id"] == 1 for r in client.get("/api/inventory").json())

    # Staff cannot read other facility data
    assert client.get("/api/inventory?facility_id=2").status_code == 403

    # Staff cannot approve or reject transfers even for their own facility
    proposals = client.get("/api/redistribution").json()
    assert len(proposals) > 0
    forbidden = client.post(
        f"/api/transfers/{proposals[0]['id']}/decision",
        headers=staff_headers,
        json={"decision": "approve"},
    )
    assert forbidden.status_code == 403

    # Staff cannot access admin user management
    assert client.get("/api/admin/users").status_code == 403
