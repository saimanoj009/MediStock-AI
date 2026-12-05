from app.config import settings
from app.main import insights_limiter


def test_health_and_security_headers(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["X-Frame-Options"] == "DENY"
    assert response.headers["Referrer-Policy"] == "strict-origin-when-cross-origin"
    assert response.headers["Cache-Control"] == "no-store"


def test_summary_and_inventory_endpoints(client):
    summary = client.get("/api/summary")
    assert summary.status_code == 200
    data = summary.json()
    for key in ("facility_count", "medicine_count", "critical_risks", "transfer_proposals"):
        assert key in data
    assert data["facility_count"] >= 1

    inv = client.get("/api/inventory")
    assert inv.status_code == 200
    assert len(inv.json()) > 0


def test_simulation_validation_and_facility_filter(client):
    bad = client.post("/api/simulate", json={"demand_multiplier": 99})
    assert bad.status_code == 422

    missing = client.post("/api/simulate", json={"demand_multiplier": 1.2, "facility_id": 99999})
    assert missing.status_code == 404

    before_summary = client.get("/api/summary").json()
    ok = client.post(
        "/api/simulate",
        json={"demand_multiplier": 2.0, "extra_supplier_delay_days": 5, "facility_id": 1},
    )
    assert ok.status_code == 200
    body = ok.json()
    assert all(r["facility_id"] == 1 for r in body["risks"])
    assert all(p["facility_id"] == 1 for p in body["procurement"])
    # Base inventory must not be mutated
    assert client.get("/api/summary").json()["usable_units"] == before_summary["usable_units"]


def test_transfer_decision_persistence_and_duplicate_guard(client):
    proposals = client.get("/api/redistribution").json()
    assert len(proposals) > 0
    pid = proposals[0]["id"]

    # Invalid proposal ID returns 404
    not_found = client.post(
        "/api/transfers/proposal-999-999-999/decision",
        json={"decision": "approve", "reviewer": "Dr. Rao"},
    )
    assert not_found.status_code == 404

    # Blank reviewer fails validation
    bad_reviewer = client.post(
        f"/api/transfers/{pid}/decision",
        json={"decision": "approve", "reviewer": "   "},
    )
    assert bad_reviewer.status_code == 422

    # Valid approval persists
    approved = client.post(
        f"/api/transfers/{pid}/decision",
        json={"decision": "approve", "reviewer": "Dr. Rao", "notes": "Urgent transfer"},
    )
    assert approved.status_code == 200
    res = approved.json()
    assert res["status"] == "approved"
    assert res["approved"] is True
    assert res["reviewer"] == "Dr. Rao"
    assert res["decided_at"] is not None

    # Duplicate decision rejected with 409
    duplicate = client.post(
        f"/api/transfers/{pid}/decision",
        json={"decision": "reject", "reviewer": "Dr. Rao"},
    )
    assert duplicate.status_code == 409

    # Subsequent GET /api/redistribution reflects persisted status
    refreshed = {p["id"]: p for p in client.get("/api/redistribution").json()}
    assert refreshed[pid]["status"] == "approved"
    assert refreshed[pid]["approved"] is True
    assert refreshed[pid]["reviewer"] == "Dr. Rao"


def test_transfer_rejection_persistence(client):
    proposals = client.get("/api/redistribution").json()
    pid = proposals[-1]["id"]
    rejected = client.post(
        f"/api/transfers/{pid}/decision",
        json={"decision": "reject", "reviewer": "Pharmacist Lee"},
    )
    assert rejected.status_code == 200
    assert rejected.json()["status"] == "rejected"
    assert rejected.json()["approved"] is False


def test_transfer_auth_enforcement_when_token_configured(client, monkeypatch):
    proposals = client.get("/api/redistribution").json()
    pid = proposals[0]["id"]
    monkeypatch.setattr(settings, "api_auth_token", "secret-demo-token")

    unauth = client.post(
        f"/api/transfers/{pid}/decision",
        json={"decision": "approve", "reviewer": "Dr. Rao"},
    )
    assert unauth.status_code == 401

    wrong = client.post(
        f"/api/transfers/{pid}/decision",
        headers={"Authorization": "Bearer wrong-token"},
        json={"decision": "approve", "reviewer": "Dr. Rao"},
    )
    assert wrong.status_code == 401

    authed = client.post(
        f"/api/transfers/{pid}/decision",
        headers={"Authorization": "Bearer secret-demo-token"},
        json={"decision": "approve", "reviewer": "Dr. Rao"},
    )
    assert authed.status_code == 200


def test_assistant_insights_and_rate_limit(client, monkeypatch):
    before_summary = client.get("/api/summary").json()
    res = client.get("/api/assistant/insights")
    assert res.status_code == 200
    body = res.json()
    assert body["mode"] == "rules-based-fallback"
    assert "Authorised human review" in body["explanation"] or "authorised human review" in body["explanation"]
    assert "top_expiry_risks" in body["verified_data"]
    assert body["verified_data"]["top_stockout_risks"][0]["explanation"]
    assert body["verified_data"]["top_stockout_risks"][0]["factors"]
    assert body["verified_data"]["top_stockout_risks"][0]["constraints"]
    assert client.get("/api/summary").json()["usable_units"] == before_summary["usable_units"]

    monkeypatch.setattr(insights_limiter, "max_requests", 2)
    insights_limiter.reset()
    assert client.get("/api/assistant/insights").status_code == 200
    assert client.get("/api/assistant/insights").status_code == 200
    assert client.get("/api/assistant/insights").status_code == 429


def test_trends_endpoint_validation_and_filtering(client):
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
    assert data_7["peak_day"] is not None

    res_f1 = client.get("/api/trends?days=14&facility_id=1")
    assert res_f1.status_code == 200
    data_f1 = res_f1.json()
    assert data_f1["facility_id"] == 1
    assert data_f1["facility_name"]
    assert len(data_f1["series"]) == 14
    assert data_f1["total_consumed"] < client.get("/api/trends?days=14").json()["total_consumed"]
