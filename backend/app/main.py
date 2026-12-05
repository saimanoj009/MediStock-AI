from collections import defaultdict, deque
from contextlib import asynccontextmanager
from datetime import date, datetime, timezone
import logging
import secrets
from threading import Lock
import time

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import func
from sqlalchemy.orm import Session

from .assistant import explain_decisions
from .config import settings
from .database import Base, SessionLocal, engine, get_db
from .engines import (
    _load_inventories,
    _load_recent_consumption,
    _stock,
    expiry_analysis,
    procurement_analysis,
    redistribution_analysis,
    stockout_analysis,
    sync_transfer_proposals,
    trends_analysis,
)
from .models import Facility, Inventory, Medicine, TransferProposal
from .schemas import SimulationRequest, TransferDecision
from .seed import seed_database

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s level=%(levelname)s logger=%(name)s msg=%(message)s",
)
logger = logging.getLogger("medistock.api")


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter keyed by client IP and route."""

    def __init__(self, max_requests: int, window_seconds: int = 60) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def check(self, key: str) -> None:
        if self.max_requests <= 0:
            return
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            bucket = self._hits[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= self.max_requests:
                logger.warning("rate_limit_exceeded key=%s limit=%d", key, self.max_requests)
                raise HTTPException(
                    status_code=429,
                    detail="Rate limit exceeded. Please wait before retrying.",
                )
            bucket.append(now)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


insights_limiter = SlidingWindowRateLimiter(settings.rate_limit_insights_per_min)
simulate_limiter = SlidingWindowRateLimiter(settings.rate_limit_simulate_per_min)


def rate_limit_insights(request: Request) -> None:
    client = request.client.host if request.client else "unknown"
    insights_limiter.check(f"insights:{client}")


def rate_limit_simulate(request: Request) -> None:
    client = request.client.host if request.client else "unknown"
    simulate_limiter.check(f"simulate:{client}")


def require_transfer_auth(
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
) -> None:
    """Enforce bearer/API-key auth on state-changing transfer decisions when configured."""
    expected = settings.api_auth_token.strip()
    if not expected:
        return
    token = ""
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    elif x_api_key:
        token = x_api_key.strip()
    if not token or not secrets.compare_digest(token, expected):
        logger.warning("unauthorized_transfer_decision_attempt")
        raise HTTPException(
            status_code=401,
            detail="Missing or invalid authorization token.",
            headers={"WWW-Authenticate": "Bearer"},
        )


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        seed_database(db)
    logger.info("startup_complete service=MediStockAI")
    yield
    logger.info("shutdown_complete service=MediStockAI")


app = FastAPI(
    title="MediStock AI API",
    description="Synthetic-data decision support for medicine stockout prevention, expiry risk and safe redistribution.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "Authorization", "X-API-Key"],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("unhandled_error path=%s method=%s", request.url.path, request.method)
    return JSONResponse(status_code=500, content={"detail": "Internal server error"})


def _compute_network_state(db: Session) -> dict:
    """Compute all network analyses in a single pass with shared DB queries."""
    today = date.today()
    inventories = _load_inventories(db)
    consumption_map = _load_recent_consumption(db, [inv.id for inv in inventories])
    risks = stockout_analysis(db, inventories=inventories, consumption_map=consumption_map)
    expiry = expiry_analysis(db, inventories=inventories, consumption_map=consumption_map)
    proposals = redistribution_analysis(
        db, inventories=inventories, consumption_map=consumption_map, risks=risks
    )
    proposals = sync_transfer_proposals(db, proposals)
    procurement = procurement_analysis(
        db,
        inventories=inventories,
        consumption_map=consumption_map,
        risks=risks,
        proposals=proposals,
    )
    total_stock = sum(_stock(inv, today) for inv in inventories)
    summary_data = {
        "facility_count": db.query(func.count(Facility.id)).scalar() or 0,
        "medicine_count": db.query(func.count(Medicine.id)).scalar() or 0,
        "inventory_records": len(risks),
        "usable_units": total_stock,
        "critical_risks": sum(1 for r in risks if r["risk"] == "critical"),
        "high_risks": sum(1 for r in risks if r["risk"] == "high"),
        "expiry_batches": len(expiry),
        "transfer_proposals": len(proposals),
        "procurement_actions": len(procurement),
    }
    return {
        "summary": summary_data,
        "risks": risks,
        "expiry": expiry,
        "transfers": proposals,
        "procurement": procurement,
    }


@app.get("/api/health")
def health():
    return {"status": "ok", "service": "MediStock AI", "data": "synthetic demonstration"}


@app.get("/api/facilities")
def facilities(db: Session = Depends(get_db)):
    return [
        {"id": f.id, "name": f.name, "city": f.city, "region": f.transit_region}
        for f in db.query(Facility).order_by(Facility.name)
    ]


@app.get("/api/medicines")
def medicines(db: Session = Depends(get_db)):
    return [
        {"id": m.id, "name": m.name, "category": m.category, "unit": m.unit}
        for m in db.query(Medicine).order_by(Medicine.name)
    ]


@app.get("/api/inventory")
def inventory(db: Session = Depends(get_db)):
    rows = []
    for inv in _load_inventories(db):
        batches = [
            {
                "id": b.id,
                "batch_code": b.batch_code,
                "quantity": b.quantity,
                "expiry_date": b.expiry_date.isoformat(),
            }
            for b in inv.batches
        ]
        rows.append({
            "id": inv.id,
            "facility": inv.facility.name,
            "facility_id": inv.facility_id,
            "medicine": inv.medicine.name,
            "medicine_id": inv.medicine_id,
            "daily_consumption": inv.daily_consumption,
            "lead_time_days": inv.lead_time_days,
            "safety_buffer_days": inv.safety_buffer_days,
            "inbound_qty": inv.inbound_qty,
            "total_stock": sum(b["quantity"] for b in batches),
            "batches": batches,
        })
    return rows


@app.get("/api/summary")
def summary(db: Session = Depends(get_db)):
    return _compute_network_state(db)["summary"]


@app.get("/api/stockout-risks")
def stockout_risks(db: Session = Depends(get_db)):
    return stockout_analysis(db)


@app.get("/api/expiry-risks")
def expiry_risks(db: Session = Depends(get_db)):
    return expiry_analysis(db)


@app.get("/api/redistribution")
def redistribution(db: Session = Depends(get_db)):
    proposals = redistribution_analysis(db)
    return sync_transfer_proposals(db, proposals)


@app.get("/api/procurement")
def procurement(db: Session = Depends(get_db)):
    return procurement_analysis(db)


@app.get("/api/trends")
def trends(
    days: int = Query(default=14, ge=7, le=30),
    facility_id: int | None = Query(default=None, gt=0),
    db: Session = Depends(get_db),
):
    if facility_id is not None and not db.get(Facility, facility_id):
        raise HTTPException(status_code=404, detail="Facility not found")
    return trends_analysis(db, days=days, facility_id=facility_id)


@app.get("/api/assistant/insights", dependencies=[Depends(rate_limit_insights)])
def assistant_insights(db: Session = Depends(get_db)):
    state = _compute_network_state(db)
    return explain_decisions(
        state["summary"],
        state["risks"],
        state["transfers"],
        state["procurement"],
        expiry=state["expiry"],
    )


@app.post("/api/simulate", dependencies=[Depends(rate_limit_simulate)])
def simulate(payload: SimulationRequest, db: Session = Depends(get_db)):
    if payload.facility_id is not None:
        exists = db.get(Facility, payload.facility_id)
        if not exists:
            raise HTTPException(status_code=404, detail="Facility not found")

    inventories = _load_inventories(db)
    consumption_map = _load_recent_consumption(db, [inv.id for inv in inventories])
    risks = stockout_analysis(
        db,
        payload.demand_multiplier,
        payload.extra_supplier_delay_days,
        inventories=inventories,
        consumption_map=consumption_map,
    )
    transfers = redistribution_analysis(
        db,
        payload.demand_multiplier,
        payload.extra_supplier_delay_days,
        inventories=inventories,
        consumption_map=consumption_map,
        risks=risks,
    )
    purchases = procurement_analysis(
        db,
        payload.demand_multiplier,
        payload.extra_supplier_delay_days,
        inventories=inventories,
        consumption_map=consumption_map,
        risks=risks,
        proposals=transfers,
    )

    if payload.facility_id is not None:
        risks = [r for r in risks if r["facility_id"] == payload.facility_id]
        transfers = [t for t in transfers if t["receiver_id"] == payload.facility_id]
        purchases = [p for p in purchases if p["facility_id"] == payload.facility_id]

    logger.info(
        "simulation_executed multiplier=%.2f extra_delay=%d facility_id=%s",
        payload.demand_multiplier,
        payload.extra_supplier_delay_days,
        payload.facility_id,
    )
    return {
        "scenario": payload.model_dump(),
        "risks": risks,
        "transfer_proposals": transfers,
        "procurement": purchases,
        "message": "Scenario is calculated in memory; base inventory has not been changed.",
    }


@app.post("/api/transfers/{proposal_id}/decision", dependencies=[Depends(require_transfer_auth)])
def transfer_decision(
    proposal_id: str,
    payload: TransferDecision,
    db: Session = Depends(get_db),
):
    proposal = (
        db.query(TransferProposal)
        .filter(TransferProposal.proposal_key == proposal_id)
        .first()
    )
    if proposal is None:
        raise HTTPException(status_code=404, detail="Proposal not found")

    if proposal.status != "proposed":
        raise HTTPException(
            status_code=409,
            detail=f"Proposal already {proposal.status}; duplicate decisions are not allowed.",
        )

    now = datetime.now(timezone.utc)
    proposal.status = "approved" if payload.decision == "approve" else "rejected"
    proposal.approved = payload.decision == "approve"
    proposal.reviewer = payload.reviewer
    proposal.decision_notes = payload.notes
    proposal.decided_at = now
    db.commit()
    db.refresh(proposal)

    logger.info(
        "transfer_decision_recorded proposal_key=%s status=%s reviewer=%s",
        proposal.proposal_key,
        proposal.status,
        proposal.reviewer,
    )
    return {
        "proposal_id": proposal.proposal_key,
        "decision": payload.decision,
        "status": proposal.status,
        "approved": proposal.approved,
        "reviewer": proposal.reviewer,
        "notes": proposal.decision_notes,
        "decided_at": proposal.decided_at.isoformat() if proposal.decided_at else None,
        "recorded": True,
        "note": "Decision persisted in audit log. No physical stock movement occurred.",
    }
