from collections import defaultdict, deque
from contextlib import asynccontextmanager
from datetime import date, datetime, timezone
import logging
import os
import secrets
from threading import Lock
import time

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from .assistant import explain_decisions
from .auth import (
    clear_auth_cookies,
    create_session_token,
    get_current_user,
    hash_password,
    require_roles,
    resolve_facility_scope,
    revoke_session,
    serialize_user,
    set_auth_cookies,
    verify_password,
)
from .bootstrap import bootstrap_admin
from .config import settings
from .database import Base, SessionLocal, engine, ensure_schema_upgrades, get_db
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
from .models import Facility, Inventory, Medicine, TransferProposal, User, UserSession
from .schemas import (
    LoginRequest,
    RoleLiteral,
    SimulationRequest,
    TransferDecision,
    UserCreateRequest,
    UserUpdateRequest,
)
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
            stale_keys = [
                k for k, dq in self._hits.items() if k != key and (not dq or dq[-1] <= cutoff)
            ]
            for stale_key in stale_keys:
                del self._hits[stale_key]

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
login_limiter = SlidingWindowRateLimiter(settings.rate_limit_login_per_min)


def _get_client_ip(request: Request) -> str:
    if os.environ.get("VERCEL") == "1" or os.environ.get("VERCEL_ENV"):
        forwarded = request.headers.get("x-forwarded-for", "").strip()
        if forwarded:
            return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def rate_limit_insights(request: Request) -> None:
    insights_limiter.check(f"insights:{_get_client_ip(request)}")


def rate_limit_simulate(request: Request) -> None:
    simulate_limiter.check(f"simulate:{_get_client_ip(request)}")


def rate_limit_login(request: Request) -> None:
    login_limiter.check(f"login:{_get_client_ip(request)}")


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(bind=engine)
    ensure_schema_upgrades(engine)
    with SessionLocal() as db:
        try:
            seed_database(db)
        except IntegrityError:
            db.rollback()
            logger.info("seed_skipped_concurrent_init")
        if settings.bootstrap_admin_email.strip() and settings.bootstrap_admin_password:
            try:
                bootstrap_admin(
                    db,
                    email=settings.bootstrap_admin_email,
                    password=settings.bootstrap_admin_password,
                    full_name=settings.bootstrap_admin_name,
                )
            except Exception as exc:
                logger.warning("bootstrap_admin_skipped_error reason=%s", str(exc))
    logger.info("startup_complete service=MediStockAI")
    yield
    logger.info("shutdown_complete service=MediStockAI")


app = FastAPI(
    title="MediStock AI API",
    description="Synthetic-data decision support for medicine stockout prevention, expiry risk and safe redistribution.",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-CSRF-Token"],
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


def _filter_proposals_for_scope(proposals: list[dict], facility_id: int | None) -> list[dict]:
    if facility_id is None:
        return proposals
    return [
        p
        for p in proposals
        if p["donor_id"] == facility_id or p["receiver_id"] == facility_id
    ]


def _compute_procurement_state(db: Session, facility_id: int | None = None) -> list[dict]:
    """Compute facility-scoped procurement recommendations without unnecessary expiry/count queries."""
    return _compute_network_state(
        db,
        facility_id=facility_id,
        include_expiry=False,
        include_summary=False,
    )["procurement"]


def _compute_network_state(
    db: Session,
    facility_id: int | None = None,
    *,
    include_expiry: bool = True,
    include_summary: bool = True,
) -> dict:
    """Compute network or facility-scoped analyses in a single pass."""
    today = date.today()
    all_inventories = _load_inventories(db)
    all_consumption = _load_recent_consumption(db, [inv.id for inv in all_inventories])
    all_risks = stockout_analysis(db, inventories=all_inventories, consumption_map=all_consumption)
    all_proposals = sync_transfer_proposals(
        db,
        redistribution_analysis(
            db,
            inventories=all_inventories,
            consumption_map=all_consumption,
            risks=all_risks,
        ),
    )
    all_procurement = procurement_analysis(
        db,
        inventories=all_inventories,
        consumption_map=all_consumption,
        risks=all_risks,
        proposals=all_proposals,
    )

    if facility_id is None:
        scoped_inventories = all_inventories
        risks = all_risks
        expiry = (
            expiry_analysis(db, inventories=all_inventories, consumption_map=all_consumption)
            if include_expiry
            else []
        )
        proposals = all_proposals
        procurement = all_procurement
    else:
        scoped_inventories = [inv for inv in all_inventories if inv.facility_id == facility_id]
        risks = [r for r in all_risks if r["facility_id"] == facility_id]
        expiry = (
            expiry_analysis(db, inventories=scoped_inventories, consumption_map=all_consumption)
            if include_expiry
            else []
        )
        proposals = _filter_proposals_for_scope(all_proposals, facility_id)
        procurement = [p for p in all_procurement if p["facility_id"] == facility_id]

    summary_data = None
    if include_summary:
        facility_count = (
            (db.query(func.count(Facility.id)).scalar() or 0)
            if facility_id is None
            else (1 if db.get(Facility, facility_id) else 0)
        )
        total_stock = sum(_stock(inv, today) for inv in scoped_inventories)
        summary_data = {
            "facility_count": facility_count,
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


@app.post("/api/auth/login", dependencies=[Depends(rate_limit_login)])
def auth_login(payload: LoginRequest, response: Response, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    user = (
        db.query(User)
        .options(joinedload(User.facility))
        .filter(User.email == email)
        .first()
    )
    if user is None or not verify_password(payload.password, user.password_hash):
        logger.warning("login_failed email=%s", email)
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    if not user.is_active:
        logger.warning("login_blocked_inactive user_id=%d", user.id)
        raise HTTPException(status_code=403, detail="Account is deactivated. Contact an administrator.")

    token, _, _ = create_session_token(user, db)
    csrf_token = secrets.token_urlsafe(24)
    set_auth_cookies(response, token, csrf_token)
    logger.info("login_success user_id=%d role=%s", user.id, user.role)
    return {"authenticated": True, "user": serialize_user(user)}


@app.post("/api/auth/logout")
def auth_logout(
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    jti = getattr(request.state, "session_jti", None)
    if jti:
        revoke_session(jti, db)
    clear_auth_cookies(response)
    logger.info("logout_success user_id=%d", current_user.id)
    return {"logged_out": True}


@app.get("/api/auth/me")
def auth_me(current_user: User = Depends(get_current_user)):
    return serialize_user(current_user)


@app.post("/api/admin/users", status_code=201)
def admin_create_user(
    payload: UserCreateRequest,
    admin_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    email = payload.email.strip().lower()
    if db.query(User).filter(User.email == email).first() is not None:
        raise HTTPException(status_code=409, detail="An account with this email already exists.")

    if payload.facility_id is not None and db.get(Facility, payload.facility_id) is None:
        raise HTTPException(status_code=404, detail="Assigned facility not found.")

    new_user = User(
        full_name=payload.full_name,
        email=email,
        password_hash=hash_password(payload.password),
        role=payload.role,
        facility_id=None if payload.role == "admin" else payload.facility_id,
        is_active=payload.is_active,
    )
    db.add(new_user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="An account with this email already exists.")
    db.refresh(new_user)
    new_user = (
        db.query(User)
        .options(joinedload(User.facility))
        .filter(User.id == new_user.id)
        .first()
    )
    logger.info("admin_user_created actor_id=%d target_id=%d role=%s", admin_user.id, new_user.id, new_user.role)
    return serialize_user(new_user)


@app.get("/api/admin/users")
def admin_list_users(
    role: RoleLiteral | None = Query(default=None),
    facility_id: int | None = Query(default=None, gt=0),
    q: str | None = Query(default=None, max_length=100),
    _: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    query = db.query(User).options(joinedload(User.facility))
    if role:
        query = query.filter(User.role == role)
    if facility_id is not None:
        query = query.filter(User.facility_id == facility_id)
    if q and q.strip():
        escaped = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        pattern = f"%{escaped}%"
        query = query.filter(
            (User.full_name.ilike(pattern, escape="\\"))
            | (User.email.ilike(pattern, escape="\\"))
        )
    users = query.order_by(User.created_at.desc()).all()
    return [serialize_user(u) for u in users]


@app.patch("/api/admin/users/{user_id}")
def admin_update_user(
    user_id: int,
    payload: UserUpdateRequest,
    admin_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    target = (
        db.query(User)
        .options(joinedload(User.facility))
        .filter(User.id == user_id)
        .first()
    )
    if target is None:
        raise HTTPException(status_code=404, detail="User not found.")

    if target.id == admin_user.id and payload.is_active is False:
        raise HTTPException(status_code=400, detail="Administrators cannot deactivate their own account.")
    if target.id == admin_user.id and payload.role is not None and payload.role != "admin":
        raise HTTPException(status_code=400, detail="Administrators cannot demote their own role.")

    new_role = payload.role if payload.role is not None else target.role
    new_facility_id = (
        None
        if new_role == "admin"
        else (payload.facility_id if payload.facility_id is not None else target.facility_id)
    )
    if new_role in ("manager", "staff") and new_facility_id is None:
        raise HTTPException(
            status_code=422,
            detail="Facility assignment is required for manager and staff accounts.",
        )
    if new_facility_id is not None and db.get(Facility, new_facility_id) is None:
        raise HTTPException(status_code=404, detail="Assigned facility not found.")

    if payload.full_name is not None:
        target.full_name = payload.full_name
    target.role = new_role
    target.facility_id = new_facility_id

    if payload.is_active is not None:
        target.is_active = payload.is_active
        if not payload.is_active:
            now = datetime.now(timezone.utc)
            db.query(UserSession).filter(
                UserSession.user_id == target.id,
                UserSession.revoked_at.is_(None),
            ).update({"revoked_at": now})

    db.commit()
    db.refresh(target)
    target = (
        db.query(User)
        .options(joinedload(User.facility))
        .filter(User.id == target.id)
        .first()
    )
    logger.info("admin_user_updated actor_id=%d target_id=%d", admin_user.id, target.id)
    return serialize_user(target)


@app.get("/api/facilities")
def facilities(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped_id = resolve_facility_scope(current_user)
    query = db.query(Facility)
    if scoped_id is not None:
        query = query.filter(Facility.id == scoped_id)
    return [
        {"id": f.id, "name": f.name, "city": f.city, "region": f.transit_region}
        for f in query.order_by(Facility.name)
    ]


@app.get("/api/medicines")
def medicines(
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return [
        {"id": m.id, "name": m.name, "category": m.category, "unit": m.unit}
        for m in db.query(Medicine).order_by(Medicine.name)
    ]


@app.get("/api/inventory")
def inventory(
    facility_id: int | None = Query(default=None, gt=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped_id = resolve_facility_scope(current_user, facility_id)
    rows = []
    for inv in _load_inventories(db, facility_id=scoped_id):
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
def summary(
    facility_id: int | None = Query(default=None, gt=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped_id = resolve_facility_scope(current_user, facility_id)
    return _compute_network_state(db, facility_id=scoped_id)["summary"]


@app.get("/api/stockout-risks")
def stockout_risks(
    facility_id: int | None = Query(default=None, gt=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped_id = resolve_facility_scope(current_user, facility_id)
    return stockout_analysis(db, facility_id=scoped_id)


@app.get("/api/expiry-risks")
def expiry_risks(
    facility_id: int | None = Query(default=None, gt=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped_id = resolve_facility_scope(current_user, facility_id)
    return expiry_analysis(db, facility_id=scoped_id)


@app.get("/api/redistribution")
def redistribution(
    facility_id: int | None = Query(default=None, gt=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped_id = resolve_facility_scope(current_user, facility_id)
    proposals = sync_transfer_proposals(db, redistribution_analysis(db))
    return _filter_proposals_for_scope(proposals, scoped_id)


@app.get("/api/procurement")
def procurement(
    facility_id: int | None = Query(default=None, gt=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped_id = resolve_facility_scope(current_user, facility_id)
    return _compute_procurement_state(db, facility_id=scoped_id)


@app.get("/api/trends")
def trends(
    days: int = Query(default=14, ge=7, le=30),
    facility_id: int | None = Query(default=None, gt=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped_id = resolve_facility_scope(current_user, facility_id)
    if scoped_id is not None and not db.get(Facility, scoped_id):
        raise HTTPException(status_code=404, detail="Facility not found")
    return trends_analysis(db, days=days, facility_id=scoped_id)


@app.get("/api/assistant/insights", dependencies=[Depends(rate_limit_insights)])
def assistant_insights(
    facility_id: int | None = Query(default=None, gt=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped_id = resolve_facility_scope(current_user, facility_id)
    state = _compute_network_state(db, facility_id=scoped_id)
    # Release DB connection before potentially slow external Gemini API call.
    db.close()
    return explain_decisions(
        state["summary"],
        state["risks"],
        state["transfers"],
        state["procurement"],
        expiry=state["expiry"],
    )


@app.post("/api/simulate", dependencies=[Depends(rate_limit_simulate)])
def simulate(
    payload: SimulationRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped_id = resolve_facility_scope(current_user, payload.facility_id)
    if scoped_id is not None:
        exists = db.get(Facility, scoped_id)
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

    if scoped_id is not None:
        risks = [r for r in risks if r["facility_id"] == scoped_id]
        transfers = _filter_proposals_for_scope(transfers, scoped_id)
        purchases = [p for p in purchases if p["facility_id"] == scoped_id]

    logger.info(
        "simulation_executed user_id=%d multiplier=%.2f extra_delay=%d facility_id=%s",
        current_user.id,
        payload.demand_multiplier,
        payload.extra_supplier_delay_days,
        scoped_id,
    )
    return {
        "scenario": {**payload.model_dump(), "facility_id": scoped_id},
        "risks": risks,
        "transfer_proposals": transfers,
        "procurement": purchases,
        "message": "Scenario is calculated in memory; base inventory has not been changed.",
    }


@app.post("/api/transfers/{proposal_id}/decision")
def transfer_decision(
    proposal_id: str,
    payload: TransferDecision,
    current_user: User = Depends(require_roles("admin", "manager")),
    db: Session = Depends(get_db),
):
    proposal = (
        db.query(TransferProposal)
        .filter(TransferProposal.proposal_key == proposal_id)
        .first()
    )
    if proposal is None:
        raise HTTPException(status_code=404, detail="Proposal not found")

    if current_user.role == "manager":
        donor_inv = db.get(Inventory, proposal.donor_inventory_id)
        receiver_inv = db.get(Inventory, proposal.receiver_inventory_id)
        involved_facilities = {
            donor_inv.facility_id if donor_inv else None,
            receiver_inv.facility_id if receiver_inv else None,
        }
        if current_user.facility_id not in involved_facilities:
            logger.warning(
                "cross_facility_transfer_denied user_id=%d facility_id=%s proposal_key=%s",
                current_user.id,
                current_user.facility_id,
                proposal_id,
            )
            raise HTTPException(status_code=404, detail="Proposal not found")

    now = datetime.now(timezone.utc)
    next_status = "approved" if payload.decision == "approve" else "rejected"
    is_approved = payload.decision == "approve"
    updated = (
        db.query(TransferProposal)
        .filter(
            TransferProposal.proposal_key == proposal_id,
            TransferProposal.status == "proposed",
        )
        .update(
            {
                TransferProposal.status: next_status,
                TransferProposal.approved: is_approved,
                TransferProposal.reviewer: current_user.full_name,
                TransferProposal.reviewer_user_id: current_user.id,
                TransferProposal.decision_notes: payload.notes,
                TransferProposal.decided_at: now,
            },
            synchronize_session=False,
        )
    )
    if updated == 0:
        db.rollback()
        db.refresh(proposal)
        raise HTTPException(
            status_code=409,
            detail=f"Proposal already {proposal.status}; duplicate decisions are not allowed.",
        )

    db.commit()
    db.refresh(proposal)

    logger.info(
        "transfer_decision_recorded proposal_key=%s status=%s reviewer_user_id=%d",
        proposal.proposal_key,
        proposal.status,
        current_user.id,
    )
    return {
        "proposal_id": proposal.proposal_key,
        "decision": payload.decision,
        "status": proposal.status,
        "approved": proposal.approved,
        "reviewer": proposal.reviewer,
        "reviewer_user_id": proposal.reviewer_user_id,
        "notes": proposal.decision_notes,
        "decided_at": proposal.decided_at.isoformat() if proposal.decided_at else None,
        "recorded": True,
        "note": "Decision persisted in audit log. No physical stock movement occurred.",
    }
