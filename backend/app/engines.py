from collections import defaultdict
from datetime import date, timedelta
from math import ceil, floor
from sqlalchemy import case, func
from sqlalchemy.orm import Session, joinedload, selectinload
from .models import Inventory, Batch, Consumption, Facility, TransferProposal

CONSUMPTION_WINDOW_DAYS = 14
EXPIRY_WARNING_DAYS = 30
TRANSFER_EXPIRY_BUFFER_DAYS = 7
ZERO_DEMAND_COVER_SENTINEL = 9999.0


def _stock(inv: Inventory, today: date) -> int:
    """Return total non-expired usable stock for an inventory record."""
    return sum(b.quantity for b in inv.batches if b.expiry_date >= today and b.quantity > 0)


def _load_inventories(db: Session, facility_id: int | None = None) -> list[Inventory]:
    """Eagerly load inventories with facility, medicine, and batch relationships."""
    query = db.query(Inventory).options(
        joinedload(Inventory.facility),
        joinedload(Inventory.medicine),
        selectinload(Inventory.batches),
    )
    if facility_id is not None:
        query = query.filter(Inventory.facility_id == facility_id)
    return query.all()


def _load_recent_consumption(
    db: Session, inventory_ids: list[int], window: int = CONSUMPTION_WINDOW_DAYS
) -> dict[int, list[float]]:
    """Batch-load up to `window` most recent consumption quantities per inventory."""
    if not inventory_ids:
        return {}
    ranked = (
        db.query(
            Consumption.inventory_id.label("inventory_id"),
            Consumption.quantity.label("quantity"),
            func.row_number()
            .over(
                partition_by=Consumption.inventory_id,
                order_by=(Consumption.consumed_on.desc(), Consumption.id.desc()),
            )
            .label("rn"),
        )
        .filter(Consumption.inventory_id.in_(inventory_ids))
        .subquery()
    )
    rows = (
        db.query(ranked.c.inventory_id, ranked.c.quantity)
        .filter(ranked.c.rn <= window)
        .order_by(ranked.c.inventory_id, ranked.c.rn)
        .all()
    )
    grouped: dict[int, list[float]] = defaultdict(list)
    for inv_id, qty in rows:
        grouped[inv_id].append(qty)
    return grouped


def _daily_demand(
    db: Session,
    inv: Inventory,
    multiplier: float = 1.0,
    consumption_map: dict[int, list[float]] | None = None,
) -> float:
    """Estimate daily demand by blending recent observations with configured baseline."""
    if consumption_map is not None:
        recent = consumption_map.get(inv.id, [])
    else:
        rows = (
            db.query(Consumption.quantity)
            .filter(Consumption.inventory_id == inv.id)
            .order_by(Consumption.consumed_on.desc())
            .limit(CONSUMPTION_WINDOW_DAYS)
            .all()
        )
        recent = [r[0] for r in rows]

    baseline = max(0.0, float(inv.daily_consumption or 0.0))
    if not recent:
        blended = baseline
    else:
        observed = sum(max(0.0, float(q)) for q in recent) / len(recent)
        if observed <= 0 and baseline <= 0:
            blended = 0.0
        else:
            blended = observed * 0.7 + baseline * 0.3

    return max(0.0, blended * multiplier)


def stockout_analysis(
    db: Session,
    multiplier: float = 1.0,
    extra_delay: int = 0,
    inventories: list[Inventory] | None = None,
    consumption_map: dict[int, list[float]] | None = None,
    facility_id: int | None = None,
) -> list[dict]:
    """Compute stockout risk, days of cover, and projected stockout date per facility-medicine."""
    today = date.today()
    inv_list = (
        inventories
        if inventories is not None
        else _load_inventories(db, facility_id=facility_id)
    )
    if consumption_map is None:
        consumption_map = _load_recent_consumption(db, [inv.id for inv in inv_list])

    output = []
    for inv in inv_list:
        usable = _stock(inv, today)
        daily = _daily_demand(db, inv, multiplier, consumption_map)
        lead = max(0, inv.lead_time_days + extra_delay)
        safety = max(0, inv.safety_buffer_days)
        required = lead + safety

        if daily <= 0:
            cover = 0.0 if usable <= 0 else ZERO_DEMAND_COVER_SENTINEL
            risk = "critical" if usable <= 0 else "healthy"
            stockout_date = today.isoformat() if usable <= 0 else None
            gap_units = 0
        else:
            # Simulate FEFO depletion across batches so soon-to-expire stock
            # does not artificially inflate days_of_cover beyond its expiry.
            t_days = 0.0
            for batch in sorted(inv.batches, key=lambda b: (b.expiry_date, b.id)):
                if batch.quantity <= 0 or batch.expiry_date < today:
                    continue
                exp_days = float((batch.expiry_date - today).days)
                if exp_days <= t_days:
                    continue
                max_consumable = (exp_days - t_days) * daily
                used = min(float(batch.quantity), max_consumable)
                t_days += used / daily
            cover = t_days
            effective_usable = min(usable, ceil(round(cover * daily, 6)))
            if usable <= 0 or cover <= 2:
                risk = "critical"
            elif cover < required:
                risk = "high"
            elif cover < required + 4:
                risk = "watch"
            else:
                risk = "healthy"

            stockout_date = (
                (today + timedelta(days=max(0, floor(cover)))).isoformat()
                if cover < 3650
                else None
            )
            gap_units = max(0, ceil(daily * required - effective_usable))

        recent_count = len(consumption_map.get(inv.id, []))
        if daily <= 0:
            explanation = (
                f"Usable stock is {usable} units with 0.0/day recorded demand; "
                + (
                    "immediate replenishment review needed because stock is zero."
                    if usable <= 0
                    else "no stockout is projected while demand remains zero."
                )
            )
        else:
            explanation = (
                f"Usable stock ({usable} units) covers {round(cover, 1)} days at "
                f"{round(daily, 2)}/day demand vs. {required} days required "
                f"({lead}d lead time + {safety}d safety buffer)."
            )

        output.append({
            "inventory_id": inv.id,
            "facility_id": inv.facility_id,
            "facility": inv.facility.name,
            "medicine_id": inv.medicine_id,
            "medicine": inv.medicine.name,
            "usable_stock": usable,
            "daily_demand": round(daily, 2),
            "days_of_cover": round(cover, 1),
            "lead_time_days": lead,
            "safety_buffer_days": safety,
            "required_cover_days": required,
            "estimated_stockout_date": stockout_date,
            "risk": risk,
            "gap_units": gap_units,
            "explanation": explanation,
            "factors": {
                "usable_stock": usable,
                "daily_demand": round(daily, 2),
                "days_of_cover": round(cover, 1),
                "lead_time_days": lead,
                "safety_buffer_days": safety,
                "required_cover_days": required,
                "gap_units": gap_units,
                "historical_days_used": recent_count,
            },
            "constraints": [
                "Excludes expired batches",
                f"Blends {recent_count}-day consumption (70%) with baseline (30%)"
                if recent_count > 0
                else "Uses configured baseline demand (no recent consumption history)",
                f"Requires {required} days cover (lead time + safety buffer)",
            ],
        })

    rank = {"critical": 0, "high": 1, "watch": 2, "healthy": 3}
    return sorted(output, key=lambda x: (rank[x["risk"]], x["days_of_cover"]))


def expiry_analysis(
    db: Session,
    inventories: list[Inventory] | None = None,
    consumption_map: dict[int, list[float]] | None = None,
    facility_id: int | None = None,
) -> list[dict]:
    """Identify batches that are expired, near-expiry, or unlikely to be consumed before expiry."""
    today = date.today()
    inv_list = (
        inventories
        if inventories is not None
        else _load_inventories(db, facility_id=facility_id)
    )
    if consumption_map is None:
        consumption_map = _load_recent_consumption(db, [inv.id for inv in inv_list])

    results = []
    for inv in inv_list:
        daily = _daily_demand(db, inv, 1.0, consumption_map)
        consumed_so_far = 0.0
        for batch in sorted(inv.batches, key=lambda b: (b.expiry_date, b.id)):
            if batch.quantity <= 0:
                continue
            days = (batch.expiry_date - today).days
            if days < 0:
                expected = 0.0
                excess = batch.quantity
            else:
                # Allocate demand sequentially under FEFO so earlier-expiring batches
                # are consumed before later-expiring batches.
                cumulative_demand = daily * days
                expected = max(0.0, cumulative_demand - consumed_so_far)
                consumed_from_batch = min(float(batch.quantity), expected)
                consumed_so_far += consumed_from_batch
                excess = max(0, ceil(batch.quantity - expected))

            if days <= EXPIRY_WARNING_DAYS or excess > 0:
                unused = min(batch.quantity, excess)
                risk = (
                    "expired"
                    if days < 0
                    else "high"
                    if days <= 14 or excess >= batch.quantity * 0.5
                    else "watch"
                )
                explanation = (
                    f"Batch {batch.batch_code} ({batch.quantity} units) expired {abs(days)} day(s) ago "
                    f"and is excluded from usable stock."
                    if days < 0
                    else f"Batch {batch.batch_code} ({batch.quantity} units) expires in {days} day(s); "
                    f"expected consumption before expiry is {round(expected, 1)} units, "
                    f"leaving {unused} estimated unused units."
                )
                results.append({
                    "batch_id": batch.id,
                    "batch_code": batch.batch_code,
                    "facility": inv.facility.name,
                    "facility_id": inv.facility_id,
                    "medicine": inv.medicine.name,
                    "medicine_id": inv.medicine_id,
                    "quantity": batch.quantity,
                    "expiry_date": batch.expiry_date.isoformat(),
                    "days_to_expiry": days,
                    "estimated_unused_units": unused,
                    "risk": risk,
                    "explanation": explanation,
                    "factors": {
                        "batch_quantity": batch.quantity,
                        "days_to_expiry": days,
                        "daily_demand": round(daily, 2),
                        "expected_consumption_before_expiry": round(expected, 1),
                        "estimated_unused_units": unused,
                    },
                    "constraints": [
                        f"Flagged when days_to_expiry <= {EXPIRY_WARNING_DAYS} or quantity exceeds expected consumption",
                        "Assumes recent average daily demand continues until expiry",
                    ],
                })
    return sorted(results, key=lambda x: (x["days_to_expiry"], -x["estimated_unused_units"]))


def redistribution_analysis(
    db: Session,
    multiplier: float = 1.0,
    extra_delay: int = 0,
    inventories: list[Inventory] | None = None,
    consumption_map: dict[int, list[float]] | None = None,
    risks: list[dict] | None = None,
) -> list[dict]:
    """Generate feasible transfer proposals without double-allocating batches or breaching donor floors."""
    today = date.today()
    inv_list = inventories if inventories is not None else _load_inventories(db)
    if consumption_map is None:
        consumption_map = _load_recent_consumption(db, [inv.id for inv in inv_list])
    if risks is None:
        risks = stockout_analysis(db, multiplier, extra_delay, inv_list, consumption_map)

    risk_map = {r["inventory_id"]: r for r in risks}
    donor_floors: dict[int, int] = {}
    donor_remaining: dict[int, int] = {}
    batch_remaining: dict[int, int] = {}

    for inv in inv_list:
        daily = _daily_demand(db, inv, multiplier, consumption_map)
        floor_units = ceil(daily * (inv.lead_time_days + inv.safety_buffer_days))
        donor_floors[inv.id] = floor_units
        donor_remaining[inv.id] = max(0, _stock(inv, today) - floor_units)
        for batch in inv.batches:
            batch_remaining[batch.id] = max(0, batch.quantity) if batch.expiry_date >= today else 0

    inv_map = {inv.id: inv for inv in inv_list}
    proposals = []
    # Prioritize receivers by stockout severity (critical -> high -> watch)
    for receiver_risk in risks:
        receiver = inv_map.get(receiver_risk["inventory_id"])
        if receiver is None:
            continue
        net_gap = max(0, receiver_risk["gap_units"] - max(0, int(receiver.inbound_qty or 0)))
        if receiver_risk["risk"] not in ("critical", "high", "watch") or net_gap <= 0:
            continue

        remaining_gap = net_gap
        candidates = []
        for donor in inv_list:
            if donor.medicine_id != receiver.medicine_id or donor.id == receiver.id:
                continue
            surplus = donor_remaining.get(donor.id, 0)
            if surplus <= 0:
                continue
            transit = 1 if donor.facility.transit_region == receiver.facility.transit_region else 3
            if transit > receiver_risk["days_of_cover"]:
                continue

            min_expiry = today + timedelta(days=transit + TRANSFER_EXPIRY_BUFFER_DAYS)
            for batch in sorted(donor.batches, key=lambda b: b.expiry_date):
                if batch.expiry_date < min_expiry:
                    continue
                if min(batch_remaining.get(batch.id, 0), surplus) > 0:
                    candidates.append((transit, batch.expiry_date, donor, batch, donor_floors[donor.id]))

        candidates.sort(key=lambda x: (x[0], x[1]))
        for transit, expiry, donor, batch, floor_units in candidates:
            if remaining_gap <= 0:
                break
            available = min(batch_remaining.get(batch.id, 0), donor_remaining.get(donor.id, 0))
            qty = min(remaining_gap, available)
            if qty <= 0:
                continue

            days_left = (expiry - today).days
            rationale = (
                f"{receiver.facility.name} has {receiver_risk['days_of_cover']} days of cover; "
                f"{donor.facility.name} can spare up to {available} units while retaining its "
                f"estimated safety-stock floor."
            )
            proposals.append({
                "id": f"proposal-{receiver.id}-{donor.id}-{batch.id}",
                "receiver_inventory_id": receiver.id,
                "donor_inventory_id": donor.id,
                "batch_id": batch.id,
                "medicine": receiver.medicine.name,
                "medicine_id": receiver.medicine_id,
                "receiver": receiver.facility.name,
                "receiver_id": receiver.facility_id,
                "donor": donor.facility.name,
                "donor_id": donor.facility_id,
                "quantity": qty,
                "batch_code": batch.batch_code,
                "batch_expiry": expiry.isoformat(),
                "transit_days": transit,
                "donor_safety_stock": floor_units,
                "status": "proposed",
                "approved": False,
                "reviewer": None,
                "decided_at": None,
                "rationale": rationale,
                "explanation": (
                    f"Transfer {qty} units of batch {batch.batch_code} (expires in {days_left}d) "
                    f"from {donor.facility.name} to {receiver.facility.name} in {transit}d transit "
                    f"while preserving donor safety stock ({floor_units} units)."
                ),
                "factors": {
                    "receiver_days_of_cover": receiver_risk["days_of_cover"],
                    "receiver_gap_units": receiver_risk["gap_units"],
                    "donor_safety_stock": floor_units,
                    "proposed_quantity": qty,
                    "transit_days": transit,
                    "batch_days_to_expiry": days_left,
                },
                "constraints": [
                    "Preserves donor safety-stock floor",
                    "Prevents batch double-allocation across receivers",
                    f"Transit ({transit}d) <= receiver days of cover ({receiver_risk['days_of_cover']}d)",
                    f"Batch expiry ({days_left}d) >= transit + {TRANSFER_EXPIRY_BUFFER_DAYS}d buffer",
                    "Requires authorised human approval",
                ],
            })
            remaining_gap -= qty
            donor_remaining[donor.id] = max(0, donor_remaining.get(donor.id, 0) - qty)
            batch_remaining[batch.id] = max(0, batch_remaining.get(batch.id, 0) - qty)

    return proposals


def sync_transfer_proposals(db: Session, proposals: list[dict]) -> list[dict]:
    """Persist generated proposals in SQLite and merge existing approval/rejection decisions."""
    from sqlalchemy.exc import IntegrityError

    if not proposals:
        return []

    keys = [p["id"] for p in proposals]
    existing_rows = (
        db.query(TransferProposal)
        .filter(TransferProposal.proposal_key.in_(keys))
        .all()
    )
    existing_map = {row.proposal_key: row for row in existing_rows}
    changed = False

    for p in proposals:
        row = existing_map.get(p["id"])
        if row is None:
            row = TransferProposal(
                proposal_key=p["id"],
                medicine_id=p["medicine_id"],
                donor_inventory_id=p["donor_inventory_id"],
                receiver_inventory_id=p["receiver_inventory_id"],
                batch_id=p["batch_id"],
                quantity=p["quantity"],
                transit_days=p["transit_days"],
                rationale=p["rationale"][:500],
                status="proposed",
                approved=False,
            )
            db.add(row)
            existing_map[p["id"]] = row
            changed = True
        elif row.status == "proposed":
            if (
                row.quantity != p["quantity"]
                or row.transit_days != p["transit_days"]
                or row.rationale != p["rationale"][:500]
            ):
                row.quantity = p["quantity"]
                row.transit_days = p["transit_days"]
                row.rationale = p["rationale"][:500]
                changed = True
        else:
            p["status"] = row.status
            p["approved"] = row.approved
            p["reviewer"] = row.reviewer
            p["decided_at"] = row.decided_at.isoformat() if row.decided_at else None

    if changed:
        try:
            db.commit()
        except IntegrityError:
            db.rollback()

    return proposals


def procurement_analysis(
    db: Session,
    multiplier: float = 1.0,
    extra_delay: int = 0,
    inventories: list[Inventory] | None = None,
    consumption_map: dict[int, list[float]] | None = None,
    risks: list[dict] | None = None,
    proposals: list[dict] | None = None,
) -> list[dict]:
    """Compute net procurement recommendations after usable stock, confirmed inbound, and transfers."""
    inv_list = inventories if inventories is not None else _load_inventories(db)
    if consumption_map is None:
        consumption_map = _load_recent_consumption(db, [inv.id for inv in inv_list])
    if risks is None:
        risks = stockout_analysis(db, multiplier, extra_delay, inv_list, consumption_map)
    if proposals is None:
        proposals = redistribution_analysis(
            db, multiplier, extra_delay, inv_list, consumption_map, risks
        )

    inv_map = {inv.id: inv for inv in inv_list}
    transfer_inbound: dict[int, int] = defaultdict(int)
    for proposal in proposals:
        if proposal.get("status") == "rejected":
            continue
        transfer_inbound[proposal["receiver_inventory_id"]] += proposal["quantity"]

    results = []
    for risk in risks:
        inv = inv_map[risk["inventory_id"]]
        daily = risk["daily_demand"]
        horizon = risk["required_cover_days"]
        usable = risk["usable_stock"]
        proposed_inbound = transfer_inbound.get(inv.id, 0)
        gross_req = ceil(daily * horizon)
        qty = max(0, gross_req - usable - inv.inbound_qty - proposed_inbound)
        if qty > 0:
            results.append({
                "inventory_id": inv.id,
                "facility_id": inv.facility_id,
                "facility": inv.facility.name,
                "medicine": inv.medicine.name,
                "medicine_id": inv.medicine_id,
                "recommended_quantity": qty,
                "forecast_horizon_days": horizon,
                "usable_stock": usable,
                "confirmed_inbound": inv.inbound_qty,
                "proposed_transfer_inbound": proposed_inbound,
                "daily_demand": daily,
                "reason": (
                    "Projected demand through lead time plus safety buffer exceeds "
                    "usable and confirmed inbound stock."
                ),
                "explanation": (
                    f"Projected {horizon}-day demand ({gross_req} units) exceeds usable stock "
                    f"({usable}), confirmed inbound ({inv.inbound_qty}), and proposed transfers "
                    f"({proposed_inbound}), leaving a net requirement of {qty} units."
                ),
                "factors": {
                    "daily_demand": daily,
                    "forecast_horizon_days": horizon,
                    "gross_requirement": gross_req,
                    "usable_stock": usable,
                    "confirmed_inbound": inv.inbound_qty,
                    "proposed_transfer_inbound": proposed_inbound,
                    "recommended_quantity": qty,
                },
                "constraints": [
                    "Counts non-expired usable stock only",
                    "Subtracts confirmed inbound and feasible proposed transfers",
                    "Rounded up to whole units; requires human procurement approval",
                ],
            })

    return sorted(results, key=lambda x: -x["recommended_quantity"])


def trends_analysis(
    db: Session,
    days: int = 14,
    facility_id: int | None = None,
) -> dict:
    """Aggregate historical daily consumption over a continuous `days` window.

    Distinguishes confirmed zero consumption (`has_data=True, consumed_units=0.0`)
    from missing/unavailable days (`has_data=False, consumed_units=None`).
    """
    today = date.today()
    end_date = today - timedelta(days=1)
    start_date = today - timedelta(days=days)

    if facility_id is not None:
        fac_row = (
            db.query(Facility.name)
            .join(Inventory, Inventory.facility_id == Facility.id)
            .filter(Inventory.facility_id == facility_id)
            .first()
        )
        facility_name = fac_row[0] if fac_row else None
    else:
        facility_name = "All facilities"

    stock_query = (
        db.query(func.coalesce(func.sum(Batch.quantity), 0))
        .join(Inventory, Batch.inventory_id == Inventory.id)
        .filter(Batch.expiry_date >= today, Batch.quantity > 0)
    )
    demand_query = db.query(
        func.coalesce(
            func.sum(
                case(
                    (Inventory.daily_consumption > 0, Inventory.daily_consumption),
                    else_=0.0,
                )
            ),
            0.0,
        )
    )
    if facility_id is not None:
        stock_query = stock_query.filter(Inventory.facility_id == facility_id)
        demand_query = demand_query.filter(Inventory.facility_id == facility_id)

    current_usable_stock = int(stock_query.scalar() or 0)
    baseline_daily_demand = round(float(demand_query.scalar() or 0.0), 2)

    cons_query = (
        db.query(
            Consumption.consumed_on,
            func.sum(Consumption.quantity).label("total_qty"),
            func.count(Consumption.id).label("record_count"),
        )
        .join(Inventory, Consumption.inventory_id == Inventory.id)
        .filter(
            Consumption.consumed_on >= start_date,
            Consumption.consumed_on <= end_date,
        )
    )
    if facility_id is not None:
        cons_query = cons_query.filter(Inventory.facility_id == facility_id)

    rows = (
        cons_query.group_by(Consumption.consumed_on)
        .order_by(Consumption.consumed_on.asc())
        .all()
    )
    by_date = {
        row.consumed_on: (round(float(row.total_qty or 0.0), 2), int(row.record_count or 0))
        for row in rows
    }

    series = []
    for offset in range(days):
        current_day = start_date + timedelta(days=offset)
        if current_day in by_date:
            qty, count = by_date[current_day]
            series.append({
                "date": current_day.isoformat(),
                "day": current_day.strftime("%a %d %b"),
                "consumed_units": qty,
                "has_data": True,
                "record_count": count,
                "data_status": "recorded",
                "baseline_daily_demand": baseline_daily_demand,
            })
        else:
            series.append({
                "date": current_day.isoformat(),
                "day": current_day.strftime("%a %d %b"),
                "consumed_units": None,
                "has_data": False,
                "record_count": 0,
                "data_status": "missing",
                "baseline_daily_demand": baseline_daily_demand,
            })

    recorded_points = [pt for pt in series if pt["has_data"]]
    days_with_data = len(recorded_points)
    missing_days = days - days_with_data
    total_consumed = round(sum(pt["consumed_units"] for pt in recorded_points), 2)
    avg_daily = round(total_consumed / days_with_data, 2) if days_with_data else 0.0
    peak_day = (
        max(recorded_points, key=lambda x: x["consumed_units"])
        if recorded_points
        else None
    )

    return {
        "days": days,
        "facility_id": facility_id,
        "facility_name": facility_name,
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
        "days_with_data": days_with_data,
        "missing_days": missing_days,
        "current_usable_stock": current_usable_stock,
        "baseline_daily_demand": baseline_daily_demand,
        "total_consumed": total_consumed,
        "average_daily_consumption": avg_daily,
        "peak_day": peak_day,
        "series": series,
    }
