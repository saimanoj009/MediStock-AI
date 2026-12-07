from datetime import date, timedelta
from math import floor
from app.models import Facility, Medicine, Inventory, Batch, Consumption, TransferProposal
from app.engines import (
    _load_recent_consumption,
    _stock,
    stockout_analysis,
    expiry_analysis,
    redistribution_analysis,
    procurement_analysis,
    sync_transfer_proposals,
    trends_analysis,
)


def _create_facility_and_medicine(db, suffix="1"):
    f = Facility(name=f"Hospital {suffix}", city="City", transit_region="Central")
    m = Medicine(name=f"Med {suffix}", category="General", unit="units", reorder_level=10)
    db.add_all([f, m])
    db.flush()
    return f, m


def test_expired_batches_excluded_from_usable_stock(isolated_db):
    db, *_ = isolated_db
    today = date.today()
    f, m = _create_facility_and_medicine(db)
    inv = Inventory(
        facility_id=f.id,
        medicine_id=m.id,
        daily_consumption=5.0,
        lead_time_days=4,
        safety_buffer_days=2,
    )
    db.add(inv)
    db.flush()
    db.add_all([
        Batch(inventory_id=inv.id, batch_code="GOOD", quantity=25, expiry_date=today + timedelta(days=20)),
        Batch(inventory_id=inv.id, batch_code="EXPIRED", quantity=100, expiry_date=today - timedelta(days=1)),
    ])
    db.commit()
    db.refresh(inv)
    assert _stock(inv, today) == 25


def test_stockout_date_and_risk_classification(isolated_db):
    db, *_ = isolated_db
    today = date.today()
    f, m = _create_facility_and_medicine(db)
    # No consumption rows -> falls back to daily_consumption=10.0
    # Usable=45 -> cover=4.5 days -> floor=4 -> required=5+3=8 -> risk="high"
    inv = Inventory(
        facility_id=f.id,
        medicine_id=m.id,
        daily_consumption=10.0,
        lead_time_days=5,
        safety_buffer_days=3,
    )
    db.add(inv)
    db.flush()
    db.add(Batch(inventory_id=inv.id, batch_code="B1", quantity=45, expiry_date=today + timedelta(days=60)))
    db.commit()

    risks = stockout_analysis(db)
    assert len(risks) == 1
    r = risks[0]
    assert r["daily_demand"] == 10.0
    assert r["days_of_cover"] == 4.5
    assert r["required_cover_days"] == 8
    assert r["risk"] == "high"
    assert r["estimated_stockout_date"] == (today + timedelta(days=floor(4.5))).isoformat()
    assert r["gap_units"] == 35  # ceil(10*8 - 45)


def test_zero_consumption_scenarios(isolated_db):
    db, *_ = isolated_db
    today = date.today()
    f1 = Facility(name="Zero With Stock", city="A", transit_region="Central")
    f2 = Facility(name="Zero Empty", city="B", transit_region="Central")
    m = Medicine(name="Rare Med", category="Special", unit="vials")
    db.add_all([f1, f2, m])
    db.flush()

    inv1 = Inventory(facility_id=f1.id, medicine_id=m.id, daily_consumption=0.0, lead_time_days=5, safety_buffer_days=3)
    inv2 = Inventory(facility_id=f2.id, medicine_id=m.id, daily_consumption=0.0, lead_time_days=5, safety_buffer_days=3)
    db.add_all([inv1, inv2])
    db.flush()
    db.add(Batch(inventory_id=inv1.id, batch_code="Z1", quantity=20, expiry_date=today + timedelta(days=90)))
    db.add(Consumption(inventory_id=inv1.id, consumed_on=today - timedelta(days=1), quantity=0.0))
    db.commit()

    risks = {r["facility"]: r for r in stockout_analysis(db)}
    assert risks["Zero With Stock"]["risk"] == "healthy"
    assert risks["Zero With Stock"]["estimated_stockout_date"] is None
    assert risks["Zero With Stock"]["gap_units"] == 0

    assert risks["Zero Empty"]["risk"] == "critical"
    assert risks["Zero Empty"]["days_of_cover"] == 0.0
    assert risks["Zero Empty"]["estimated_stockout_date"] == today.isoformat()


def test_redistribution_prevents_batch_double_allocation_and_respects_floor(isolated_db):
    db, *_ = isolated_db
    today = date.today()
    donor_f = Facility(name="Donor", city="A", transit_region="Central")
    recv1_f = Facility(name="Recv1", city="B", transit_region="Central")
    recv2_f = Facility(name="Recv2", city="C", transit_region="Central")
    m = Medicine(name="Amoxicillin", category="Antibiotic", unit="caps")
    db.add_all([donor_f, recv1_f, recv2_f, m])
    db.flush()

    # Donor: daily=10, required=5+3=8 -> floor=80. Total stock=110 (Batch1=20, Batch2=90) -> surplus=30.
    donor_inv = Inventory(facility_id=donor_f.id, medicine_id=m.id, daily_consumption=10.0, lead_time_days=5, safety_buffer_days=3)
    # Recv1: daily=10, required=5+3=8, stock=20 -> cover=2.0 (critical), transit=1 <= 2.0, gap=60
    recv1_inv = Inventory(facility_id=recv1_f.id, medicine_id=m.id, daily_consumption=10.0, lead_time_days=5, safety_buffer_days=3)
    # Recv2: daily=10, required=5+3=8, stock=20 -> cover=2.0 (critical), transit=1 <= 2.0, gap=60
    recv2_inv = Inventory(facility_id=recv2_f.id, medicine_id=m.id, daily_consumption=10.0, lead_time_days=5, safety_buffer_days=3)
    db.add_all([donor_inv, recv1_inv, recv2_inv])
    db.flush()

    b1 = Batch(inventory_id=donor_inv.id, batch_code="D-SOON", quantity=20, expiry_date=today + timedelta(days=20))
    b2 = Batch(inventory_id=donor_inv.id, batch_code="D-LATER", quantity=90, expiry_date=today + timedelta(days=90))
    b_r1 = Batch(inventory_id=recv1_inv.id, batch_code="R1", quantity=20, expiry_date=today + timedelta(days=60))
    b_r2 = Batch(inventory_id=recv2_inv.id, batch_code="R2", quantity=20, expiry_date=today + timedelta(days=60))
    db.add_all([b1, b2, b_r1, b_r2])
    db.commit()

    proposals = redistribution_analysis(db)
    total_from_b1 = sum(p["quantity"] for p in proposals if p["batch_id"] == b1.id)
    total_from_donor = sum(p["quantity"] for p in proposals if p["donor_inventory_id"] == donor_inv.id)

    # Batch D-SOON has 20 units: must never be allocated > 20 across receivers
    assert total_from_b1 <= 20
    # Donor surplus above floor (110 - 80 = 30) must never be exceeded
    assert total_from_donor == 30
    assert 110 - total_from_donor >= 80


def test_redistribution_rejects_short_expiry_batches(isolated_db):
    db, *_ = isolated_db
    today = date.today()
    donor_f = Facility(name="DonorExp", city="A", transit_region="Central")
    recv_f = Facility(name="RecvExp", city="B", transit_region="Central")
    m = Medicine(name="Insulin", category="Endocrine", unit="vials")
    db.add_all([donor_f, recv_f, m])
    db.flush()

    donor_inv = Inventory(facility_id=donor_f.id, medicine_id=m.id, daily_consumption=2.0, lead_time_days=4, safety_buffer_days=2)
    recv_inv = Inventory(facility_id=recv_f.id, medicine_id=m.id, daily_consumption=5.0, lead_time_days=4, safety_buffer_days=2)
    db.add_all([donor_inv, recv_inv])
    db.flush()

    # Transit is 1 day + 7 day buffer = 8 days minimum expiry; batch expires in 5 days -> ineligible
    db.add(Batch(inventory_id=donor_inv.id, batch_code="TOO-SHORT", quantity=50, expiry_date=today + timedelta(days=5)))
    db.add(Batch(inventory_id=recv_inv.id, batch_code="LOW", quantity=10, expiry_date=today + timedelta(days=60)))
    db.commit()

    proposals = redistribution_analysis(db)
    assert proposals == []


def test_expiry_and_procurement_calculations(isolated_db):
    db, *_ = isolated_db
    today = date.today()
    f, m = _create_facility_and_medicine(db, "Proc")
    # daily=10, lead=5, safety=3 -> horizon=8 -> required=80. usable=30, inbound=15 -> net procurement=35
    inv = Inventory(
        facility_id=f.id,
        medicine_id=m.id,
        daily_consumption=10.0,
        lead_time_days=5,
        safety_buffer_days=3,
        inbound_qty=15,
    )
    db.add(inv)
    db.flush()
    db.add(Batch(inventory_id=inv.id, batch_code="EXP-WATCH", quantity=30, expiry_date=today + timedelta(days=20)))
    db.commit()

    exp = expiry_analysis(db)
    assert len(exp) == 1
    assert exp[0]["batch_code"] == "EXP-WATCH"

    proc = procurement_analysis(db)
    assert len(proc) == 1
    assert proc[0]["recommended_quantity"] == 35
    assert proc[0]["facility_id"] == f.id


def test_sync_transfer_proposals_does_not_mutate_stock(isolated_db):
    db, *_ = isolated_db
    today = date.today()
    donor_f = Facility(name="DonorSync", city="A", transit_region="Central")
    recv_f = Facility(name="RecvSync", city="B", transit_region="Central")
    m = Medicine(name="ORS", category="Rehydration", unit="sachets")
    db.add_all([donor_f, recv_f, m])
    db.flush()

    donor_inv = Inventory(facility_id=donor_f.id, medicine_id=m.id, daily_consumption=5.0, lead_time_days=4, safety_buffer_days=2)
    recv_inv = Inventory(facility_id=recv_f.id, medicine_id=m.id, daily_consumption=10.0, lead_time_days=4, safety_buffer_days=2)
    db.add_all([donor_inv, recv_inv])
    db.flush()

    b_donor = Batch(inventory_id=donor_inv.id, batch_code="DS1", quantity=100, expiry_date=today + timedelta(days=90))
    b_recv = Batch(inventory_id=recv_inv.id, batch_code="RS1", quantity=20, expiry_date=today + timedelta(days=90))
    db.add_all([b_donor, b_recv])
    db.commit()

    proposals = sync_transfer_proposals(db, redistribution_analysis(db))
    assert len(proposals) == 1
    assert db.query(TransferProposal).count() == 1
    db.refresh(b_donor)
    db.refresh(b_recv)
    assert b_donor.quantity == 100
    assert b_recv.quantity == 20


def test_explainability_metadata_present_across_all_engines(isolated_db):
    db, *_ = isolated_db
    today = date.today()
    donor_f = Facility(name="DonorExpMeta", city="A", transit_region="Central")
    recv_f = Facility(name="RecvExpMeta", city="B", transit_region="Central")
    m = Medicine(name="Metformin", category="Diabetes", unit="tablets")
    db.add_all([donor_f, recv_f, m])
    db.flush()

    donor_inv = Inventory(facility_id=donor_f.id, medicine_id=m.id, daily_consumption=5.0, lead_time_days=4, safety_buffer_days=2)
    recv_inv = Inventory(facility_id=recv_f.id, medicine_id=m.id, daily_consumption=20.0, lead_time_days=5, safety_buffer_days=3)
    db.add_all([donor_inv, recv_inv])
    db.flush()

    db.add(Batch(inventory_id=donor_inv.id, batch_code="DM1", quantity=80, expiry_date=today + timedelta(days=25)))
    db.add(Batch(inventory_id=recv_inv.id, batch_code="RM1", quantity=40, expiry_date=today + timedelta(days=90)))
    db.commit()

    for dataset in (
        stockout_analysis(db),
        expiry_analysis(db),
        redistribution_analysis(db),
        procurement_analysis(db),
    ):
        assert len(dataset) >= 1
        item = dataset[0]
        assert isinstance(item["explanation"], str) and len(item["explanation"]) > 10
        assert isinstance(item["factors"], dict) and len(item["factors"]) >= 3
        assert isinstance(item["constraints"], list) and len(item["constraints"]) >= 2


def test_trends_analysis_date_ranges_facility_filter_and_empty_data(isolated_db):
    db, *_ = isolated_db
    today = date.today()

    # Empty DB returns continuous 14-day range marked as missing (not zero)
    empty_trends = trends_analysis(db, days=14)
    assert len(empty_trends["series"]) == 14
    assert empty_trends["days_with_data"] == 0
    assert empty_trends["missing_days"] == 14
    assert all(pt["has_data"] is False and pt["consumed_units"] is None for pt in empty_trends["series"])
    assert all(pt["data_status"] == "missing" for pt in empty_trends["series"])
    assert empty_trends["total_consumed"] == 0.0
    assert empty_trends["average_daily_consumption"] == 0.0
    assert empty_trends["peak_day"] is None
    assert empty_trends["facility_name"] == "All facilities"

    f1 = Facility(name="TrendF1", city="A", transit_region="Central")
    f2 = Facility(name="TrendF2", city="B", transit_region="South")
    m = Medicine(name="Paracetamol", category="Analgesic", unit="tablets")
    db.add_all([f1, f2, m])
    db.flush()

    inv1 = Inventory(facility_id=f1.id, medicine_id=m.id, daily_consumption=10.0)
    inv2 = Inventory(facility_id=f2.id, medicine_id=m.id, daily_consumption=5.0)
    db.add_all([inv1, inv2])
    db.flush()

    db.add(Batch(inventory_id=inv1.id, batch_code="T1", quantity=50, expiry_date=today + timedelta(days=30)))
    db.add(Batch(inventory_id=inv2.id, batch_code="T2", quantity=25, expiry_date=today + timedelta(days=30)))

    # Seed recorded consumption (including confirmed zero on day-2), missing on other days, and day-20 outside 7d
    db.add_all([
        Consumption(inventory_id=inv1.id, consumed_on=today - timedelta(days=1), quantity=12.0),
        Consumption(inventory_id=inv2.id, consumed_on=today - timedelta(days=1), quantity=6.0),
        Consumption(inventory_id=inv1.id, consumed_on=today - timedelta(days=2), quantity=0.0),
        Consumption(inventory_id=inv1.id, consumed_on=today - timedelta(days=20), quantity=10.0),
    ])
    db.commit()

    all_7 = trends_analysis(db, days=7)
    assert len(all_7["series"]) == 7
    assert all_7["days_with_data"] == 2
    assert all_7["missing_days"] == 5
    assert all_7["total_consumed"] == 18.0
    assert all_7["average_daily_consumption"] == 9.0  # 18 / 2 recorded days
    assert all_7["current_usable_stock"] == 75

    # Verify confirmed zero vs missing day distinction
    by_date = {pt["date"]: pt for pt in all_7["series"]}
    zero_day = by_date[(today - timedelta(days=2)).isoformat()]
    missing_day = by_date[(today - timedelta(days=3)).isoformat()]
    assert zero_day["has_data"] is True
    assert zero_day["consumed_units"] == 0.0
    assert zero_day["data_status"] == "recorded"
    assert missing_day["has_data"] is False
    assert missing_day["consumed_units"] is None
    assert missing_day["data_status"] == "missing"

    all_30 = trends_analysis(db, days=30)
    assert len(all_30["series"]) == 30
    assert all_30["days_with_data"] == 3
    assert all_30["total_consumed"] == 28.0

    f1_30 = trends_analysis(db, days=30, facility_id=f1.id)
    assert f1_30["facility_id"] == f1.id
    assert f1_30["facility_name"] == "TrendF1"
    assert f1_30["total_consumed"] == 22.0
    assert f1_30["current_usable_stock"] == 50


def test_procurement_excludes_rejected_proposals_and_includes_proposed_or_approved(isolated_db):
    db, *_ = isolated_db
    today = date.today()
    f, m = _create_facility_and_medicine(db, "RejProc")
    inv = Inventory(
        facility_id=f.id,
        medicine_id=m.id,
        daily_consumption=10.0,
        lead_time_days=5,
        safety_buffer_days=3,
        inbound_qty=0,
    )
    db.add(inv)
    db.flush()
    db.add(Batch(inventory_id=inv.id, batch_code="RP1", quantity=20, expiry_date=today + timedelta(days=60)))
    db.commit()

    # Required = 10 * 8 = 80, usable = 20 -> gross gap = 60
    rejected_proposal = {
        "receiver_inventory_id": inv.id,
        "quantity": 25,
        "status": "rejected",
    }
    proc_rejected = procurement_analysis(db, proposals=[rejected_proposal])
    assert proc_rejected[0]["proposed_transfer_inbound"] == 0
    assert proc_rejected[0]["recommended_quantity"] == 60

    proposed_proposal = {
        "receiver_inventory_id": inv.id,
        "quantity": 25,
        "status": "proposed",
    }
    proc_proposed = procurement_analysis(db, proposals=[proposed_proposal])
    assert proc_proposed[0]["proposed_transfer_inbound"] == 25
    assert proc_proposed[0]["recommended_quantity"] == 35

    approved_proposal = {
        "receiver_inventory_id": inv.id,
        "quantity": 25,
        "status": "approved",
    }
    proc_approved = procurement_analysis(db, proposals=[approved_proposal])
    assert proc_approved[0]["proposed_transfer_inbound"] == 25
    assert proc_approved[0]["recommended_quantity"] == 35


def test_extreme_inventory_values_and_negative_batch_quantities(isolated_db):
    db, *_ = isolated_db
    today = date.today()
    f, m = _create_facility_and_medicine(db, "Extreme")
    inv = Inventory(
        facility_id=f.id,
        medicine_id=m.id,
        daily_consumption=10.0,
        lead_time_days=0,
        safety_buffer_days=0,
    )
    db.add(inv)
    db.flush()
    db.add_all([
        Batch(inventory_id=inv.id, batch_code="NEG", quantity=-15, expiry_date=today + timedelta(days=30)),
        Batch(inventory_id=inv.id, batch_code="POS", quantity=20, expiry_date=today + timedelta(days=30)),
    ])
    db.commit()
    db.refresh(inv)

    assert _stock(inv, today) == 20
    exp = expiry_analysis(db)
    assert all(e["batch_code"] != "NEG" for e in exp)

    low_mult = stockout_analysis(db, multiplier=0.1)[0]
    high_mult = stockout_analysis(db, multiplier=5.0)[0]
    assert low_mult["daily_demand"] == 1.0
    assert low_mult["days_of_cover"] == 20.0
    assert high_mult["daily_demand"] == 50.0
    assert high_mult["days_of_cover"] == 0.4
    assert high_mult["risk"] == "critical"


def test_load_recent_consumption_bounded_window(isolated_db):
    db, *_ = isolated_db
    today = date.today()
    f, m = _create_facility_and_medicine(db, "Window")
    inv = Inventory(facility_id=f.id, medicine_id=m.id, daily_consumption=5.0)
    db.add(inv)
    db.flush()

    # Insert 20 days of consumption; window=5 should return only the 5 most recent quantities
    for offset in range(1, 21):
        db.add(
            Consumption(
                inventory_id=inv.id,
                consumed_on=today - timedelta(days=offset),
                quantity=float(offset),
            )
        )
    db.commit()

    grouped = _load_recent_consumption(db, [inv.id], window=5)
    assert grouped[inv.id] == [1.0, 2.0, 3.0, 4.0, 5.0]


def test_expiry_analysis_fefo_multi_batch_allocation(isolated_db):
    db, *_ = isolated_db
    today = date.today()
    f, m = _create_facility_and_medicine(db, "FefoExp")
    inv = Inventory(facility_id=f.id, medicine_id=m.id, daily_consumption=10.0)
    db.add(inv)
    db.flush()

    # Batch 1 expires in 5d (50 units -> consumes all 50 units of demand over days 0..5).
    # Batch 2 expires in 6d (30 units -> only 10 units of demand remain in day 5..6, so 20 unused).
    b1 = Batch(inventory_id=inv.id, batch_code="FEFO-1", quantity=50, expiry_date=today + timedelta(days=5))
    b2 = Batch(inventory_id=inv.id, batch_code="FEFO-2", quantity=30, expiry_date=today + timedelta(days=6))
    db.add_all([b1, b2])
    db.commit()

    by_code = {item["batch_code"]: item for item in expiry_analysis(db)}
    assert by_code["FEFO-1"]["estimated_unused_units"] == 0
    assert by_code["FEFO-2"]["estimated_unused_units"] == 20


def test_stockout_analysis_accounts_for_imminent_batch_expiry(isolated_db):
    db, *_ = isolated_db
    today = date.today()
    f, m = _create_facility_and_medicine(db, "ExpStockout")
    inv = Inventory(
        facility_id=f.id,
        medicine_id=m.id,
        daily_consumption=10.0,
        lead_time_days=5,
        safety_buffer_days=3,
    )
    db.add(inv)
    db.flush()
    # 100 units expiring in 2 days: at 10/day only 20 units can be used before expiry -> cover = 2.0d (critical)
    db.add(Batch(inventory_id=inv.id, batch_code="SHORT-2D", quantity=100, expiry_date=today + timedelta(days=2)))
    db.commit()

    risk = stockout_analysis(db)[0]
    assert risk["usable_stock"] == 100
    assert risk["days_of_cover"] == 2.0
    assert risk["risk"] == "critical"


def test_redistribution_respects_receiver_inbound_qty(isolated_db):
    db, *_ = isolated_db
    today = date.today()
    donor_f = Facility(name="DonorInbound", city="A", transit_region="Central")
    recv_f = Facility(name="RecvInbound", city="B", transit_region="Central")
    m = Medicine(name="Ceftriaxone", category="Antibiotic", unit="vials")
    db.add_all([donor_f, recv_f, m])
    db.flush()

    donor_inv = Inventory(facility_id=donor_f.id, medicine_id=m.id, daily_consumption=5.0, lead_time_days=4, safety_buffer_days=2)
    # Receiver gap is 10*6 - 20 = 40, but inbound_qty=40 already covers it -> no transfer needed
    recv_inv = Inventory(facility_id=recv_f.id, medicine_id=m.id, daily_consumption=10.0, lead_time_days=4, safety_buffer_days=2, inbound_qty=40)
    db.add_all([donor_inv, recv_inv])
    db.flush()

    db.add(Batch(inventory_id=donor_inv.id, batch_code="DI1", quantity=100, expiry_date=today + timedelta(days=90)))
    db.add(Batch(inventory_id=recv_inv.id, batch_code="RI1", quantity=20, expiry_date=today + timedelta(days=90)))
    db.commit()

    assert redistribution_analysis(db) == []
