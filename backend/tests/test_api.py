from app.bootstrap import bootstrap_admin
from app.config import settings
from app.main import _compute_network_state, insights_limiter
from app.models import Batch


def _login_as_admin(client, db):
    bootstrap_admin(db, "admin@medistock.health", "AdminPass!2026", "Dr. Admin")
    res = client.post(
        "/api/auth/login",
        json={"email": "admin@medistock.health", "password": "AdminPass!2026"},
    )
    assert res.status_code == 200
    csrf = client.cookies.get(settings.csrf_cookie_name)
    return {"X-CSRF-Token": csrf}


def test_health_and_security_headers(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["X-Frame-Options"] == "DENY"
    assert response.headers["Referrer-Policy"] == "strict-origin-when-cross-origin"
    assert response.headers["Cache-Control"] == "no-store"


def test_summary_and_inventory_endpoints(client, isolated_db):
    db, *_ = isolated_db
    _login_as_admin(client, db)

    summary = client.get("/api/summary")
    assert summary.status_code == 200
    data = summary.json()
    for key in ("facility_count", "medicine_count", "critical_risks", "transfer_proposals"):
        assert key in data
    assert data["facility_count"] >= 1

    inv = client.get("/api/inventory")
    assert inv.status_code == 200
    assert len(inv.json()) > 0


def test_simulation_validation_and_facility_filter(client, isolated_db):
    db, *_ = isolated_db
    headers = _login_as_admin(client, db)

    bad = client.post("/api/simulate", headers=headers, json={"demand_multiplier": 99})
    assert bad.status_code == 422

    missing = client.post(
        "/api/simulate", headers=headers, json={"demand_multiplier": 1.2, "facility_id": 99999}
    )
    assert missing.status_code == 404

    before_summary = client.get("/api/summary").json()
    ok = client.post(
        "/api/simulate",
        headers=headers,
        json={"demand_multiplier": 2.0, "extra_supplier_delay_days": 5, "facility_id": 1},
    )
    assert ok.status_code == 200
    body = ok.json()
    assert all(r["facility_id"] == 1 for r in body["risks"])
    assert all(p["facility_id"] == 1 for p in body["procurement"])
    assert client.get("/api/summary").json()["usable_units"] == before_summary["usable_units"]


def test_transfer_decision_persistence_and_duplicate_guard(client, isolated_db):
    db, *_ = isolated_db
    headers = _login_as_admin(client, db)

    proposals = client.get("/api/redistribution").json()
    assert len(proposals) > 0
    pid = proposals[0]["id"]

    not_found = client.post(
        "/api/transfers/proposal-999-999-999/decision",
        headers=headers,
        json={"decision": "approve", "reviewer": "Dr. Admin"},
    )
    assert not_found.status_code == 404

    bad_reviewer = client.post(
        f"/api/transfers/{pid}/decision",
        headers=headers,
        json={"decision": "approve", "reviewer": "   "},
    )
    assert bad_reviewer.status_code == 422

    approved = client.post(
        f"/api/transfers/{pid}/decision",
        headers=headers,
        json={"decision": "approve", "notes": "Urgent transfer"},
    )
    assert approved.status_code == 200
    res = approved.json()
    assert res["status"] == "approved"
    assert res["approved"] is True
    assert res["reviewer"] == "Dr. Admin"
    assert res["reviewer_user_id"] is not None
    assert res["decided_at"] is not None

    duplicate = client.post(
        f"/api/transfers/{pid}/decision",
        headers=headers,
        json={"decision": "reject"},
    )
    assert duplicate.status_code == 409

    refreshed = {p["id"]: p for p in client.get("/api/redistribution").json()}
    assert refreshed[pid]["status"] == "approved"
    assert refreshed[pid]["approved"] is True
    assert refreshed[pid]["reviewer"] == "Dr. Admin"


def test_transfer_rejection_persistence(client, isolated_db):
    db, *_ = isolated_db
    headers = _login_as_admin(client, db)

    proposals = client.get("/api/redistribution").json()
    pid = proposals[-1]["id"]
    rejected = client.post(
        f"/api/transfers/{pid}/decision",
        headers=headers,
        json={"decision": "reject"},
    )
    assert rejected.status_code == 200
    assert rejected.json()["status"] == "rejected"
    assert rejected.json()["approved"] is False


def test_assistant_insights_and_rate_limit(client, isolated_db, monkeypatch):
    db, *_ = isolated_db
    _login_as_admin(client, db)

    before_summary = client.get("/api/summary").json()
    res = client.get("/api/assistant/insights")
    assert res.status_code == 200
    body = res.json()
    assert body["mode"] == "rules-based-fallback"
    assert "authorised human review" in body["explanation"].lower()
    assert "top_expiry_risks" in body["verified_data"]
    assert body["verified_data"]["top_stockout_risks"][0]["explanation"]
    assert client.get("/api/summary").json()["usable_units"] == before_summary["usable_units"]

    monkeypatch.setattr(insights_limiter, "max_requests", 2)
    insights_limiter.reset()
    assert client.get("/api/assistant/insights").status_code == 200
    assert client.get("/api/assistant/insights").status_code == 200
    assert client.get("/api/assistant/insights").status_code == 429


def test_trends_endpoint_validation_and_filtering(client, isolated_db):
    db, *_ = isolated_db
    _login_as_admin(client, db)

    assert client.get("/api/trends?days=3").status_code == 422
    assert client.get("/api/trends?days=45").status_code == 422
    assert client.get("/api/trends?facility_id=99999").status_code == 404

    res_7 = client.get("/api/trends?days=7")
    assert res_7.status_code == 200
    data_7 = res_7.json()
    assert data_7["days"] == 7
    assert data_7["days_with_data"] == 7
    assert data_7["missing_days"] == 0
    assert data_7["facility_name"] == "All facilities"
    assert len(data_7["series"]) == 7
    assert data_7["total_consumed"] > 0

    res_f1 = client.get("/api/trends?days=14&facility_id=1")
    assert res_f1.status_code == 200
    data_f1 = res_f1.json()
    assert data_f1["facility_id"] == 1
    assert data_f1["facility_name"]
    assert len(data_f1["series"]) == 14
    assert data_f1["total_consumed"] < client.get("/api/trends?days=14").json()["total_consumed"]


def test_procurement_api_respects_persisted_rejected_transfer(client, isolated_db):
    db, *_ = isolated_db
    headers = _login_as_admin(client, db)

    proposals = client.get("/api/redistribution").json()
    proc_before = {p["inventory_id"]: p for p in client.get("/api/procurement").json()}
    target_prop = next(
        (p for p in proposals if p["receiver_inventory_id"] in proc_before),
        None,
    )
    assert target_prop is not None
    recv_id = target_prop["receiver_inventory_id"]
    before_qty = proc_before[recv_id]["recommended_quantity"]
    before_inbound = proc_before[recv_id]["proposed_transfer_inbound"]

    rej = client.post(
        f"/api/transfers/{target_prop['id']}/decision",
        headers=headers,
        json={"decision": "reject"},
    )
    assert rej.status_code == 200

    proc_after = {p["inventory_id"]: p for p in client.get("/api/procurement").json()}
    assert proc_after[recv_id]["proposed_transfer_inbound"] == before_inbound - target_prop["quantity"]
    assert proc_after[recv_id]["recommended_quantity"] == before_qty + target_prop["quantity"]


def test_simulation_extreme_multipliers_0_1_and_5_0(client, isolated_db):
    db, *_ = isolated_db
    headers = _login_as_admin(client, db)

    low = client.post("/api/simulate", headers=headers, json={"demand_multiplier": 0.1})
    assert low.status_code == 200

    high = client.post("/api/simulate", headers=headers, json={"demand_multiplier": 5.0})
    assert high.status_code == 200
    high_critical = sum(1 for r in high.json()["risks"] if r["risk"] == "critical")
    low_critical = sum(1 for r in low.json()["risks"] if r["risk"] == "critical")
    assert high_critical >= low_critical


def test_procurement_endpoint_matches_network_state_and_handles_approved_rejected_proposed(
    client, isolated_db
):
    db, *_ = isolated_db
    headers = _login_as_admin(client, db)
    initial_stock = sum(b.quantity for b in db.query(Batch).all())

    # 1. Exact match with _compute_network_state["procurement"]
    api_proc = client.get("/api/procurement").json()
    state_proc = _compute_network_state(db)["procurement"]
    assert api_proc == state_proc

    # 2. Approve one proposal targeting a procurement receiver and reject another proposal
    proposals = client.get("/api/redistribution").json()
    proc_map = {p["inventory_id"]: p for p in api_proc}
    matching = [p for p in proposals if p["receiver_inventory_id"] in proc_map]
    assert len(matching) >= 1
    assert len(proposals) >= 2

    approved_prop = matching[0]
    rejected_prop = next(p for p in proposals if p["id"] != approved_prop["id"])

    assert (
        client.post(
            f"/api/transfers/{approved_prop['id']}/decision",
            headers=headers,
            json={"decision": "approve"},
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/transfers/{rejected_prop['id']}/decision",
            headers=headers,
            json={"decision": "reject"},
        ).status_code
        == 200
    )

    after_api_proc = client.get("/api/procurement").json()
    after_state_proc = _compute_network_state(db)["procurement"]
    assert after_api_proc == after_state_proc

    # Physical inventory quantities must remain unchanged
    assert sum(b.quantity for b in db.query(Batch).all()) == initial_stock


def test_assistant_gemini_mode_and_fallback_paths(monkeypatch):
    import app.assistant as assistant_mod

    class _FakeResp:
        def __init__(self, text):
            self.text = text

    class _FakeModels:
        def __init__(self, result=None, exc=None):
            self._result = result
            self._exc = exc

        def generate_content(self, **_kwargs):
            if self._exc:
                raise self._exc
            return self._result

    class _FakeClient:
        def __init__(self, result=None, exc=None):
            self.models = _FakeModels(result=result, exc=exc)

    monkeypatch.setattr(assistant_mod.settings, "gemini_api_key", "test-key")
    monkeypatch.setattr(
        assistant_mod,
        "_get_genai_client",
        lambda _k: _FakeClient(result=_FakeResp("  Verified Gemini brief.  ")),
    )
    ok = assistant_mod.explain_decisions({}, [], [], [])
    assert ok["mode"] == "gemini"
    assert ok["explanation"] == "Verified Gemini brief."

    monkeypatch.setattr(
        assistant_mod,
        "_get_genai_client",
        lambda _k: _FakeClient(result=_FakeResp("")),
    )
    empty_fb = assistant_mod.explain_decisions({}, [], [], [])
    assert empty_fb["mode"] == "rules-based-fallback"

    monkeypatch.setattr(
        assistant_mod,
        "_get_genai_client",
        lambda _k: _FakeClient(exc=RuntimeError("upstream timeout")),
    )
    err_fb = assistant_mod.explain_decisions({}, [], [], [])
    assert err_fb["mode"] == "rules-based-fallback"


def test_empty_database_api_endpoints(isolated_db, monkeypatch):
    from fastapi.testclient import TestClient
    from app.bootstrap import bootstrap_admin
    from app.database import get_db
    import app.main as main_module

    db, TestingSessionLocal, test_engine = isolated_db
    bootstrap_admin(db, "admin@medistock.health", "AdminPass!2026", "Admin")
    monkeypatch.setattr(main_module, "engine", test_engine)
    monkeypatch.setattr(main_module, "SessionLocal", TestingSessionLocal)
    monkeypatch.setattr(main_module, "seed_database", lambda _db: None)

    def override_get_db():
        s = TestingSessionLocal()
        try:
            yield s
        finally:
            s.close()

    main_module.app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(main_module.app) as empty_client:
            login = empty_client.post(
                "/api/auth/login",
                json={"email": "admin@medistock.health", "password": "AdminPass!2026"},
            )
            assert login.status_code == 200
            summary = empty_client.get("/api/summary")
            assert summary.status_code == 200
            assert summary.json()["usable_units"] == 0
            assert empty_client.get("/api/stockout-risks").json() == []
            assert empty_client.get("/api/expiry-risks").json() == []
            assert empty_client.get("/api/redistribution").json() == []
            assert empty_client.get("/api/procurement").json() == []
    finally:
        main_module.app.dependency_overrides.clear()
