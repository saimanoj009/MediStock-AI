# MediStock AI
**Predict medicine shortages before they happen. Redistribute safely. Reduce avoidable expiry.**

MediStock AI is a competition-ready demonstration of a healthcare medicine-supply intelligence platform. It uses simulated facility inventory, batch expiry dates, historical consumption and supplier lead times to generate explainable operational recommendations.

> **Important:** This is a decision-support prototype using synthetic data. It is not a medical device, does not prescribe treatment, and must not automatically execute medicine transfers or purchases. All proposals require review and approval by authorised personnel.

## What is included

- Multi-facility medicine inventory with batch-level expiry dates.
- Stockout risk calculations using recent consumption, usable stock, lead time and safety buffer.
- Expiry risk analysis using expected consumption before each batch expires.
- Constrained redistribution proposals that preserve donor safety stock and account for transit time and expiry.
- Procurement planning that accounts for usable stock, confirmed inbound stock, transfers and lead time.
- What-if simulator for demand spikes and supplier delays.
- Optional Gemini-powered explanations. The deterministic engine remains functional without a Gemini key.
- API validation, automated tests, health endpoint, API documentation and responsive frontend.

## Architecture

```text
React + Vite dashboard
        |
        | HTTP / JSON
        v
FastAPI application
  |        |          |
  |        |          +-- Optional Gemini explanation service
  |        +------------- Decision engines
  |                       - stockout
  |                       - expiry
  |                       - redistribution
  |                       - procurement
  +----------------------- SQLite database (demo)
```

## Quick start (Windows PowerShell)

### 1. Backend

```powershell
cd backend
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
uvicorn app.main:app --reload
```

API: `http://localhost:8000`  
Interactive API docs: `http://localhost:8000/docs`

### 2. Frontend (new terminal)

```powershell
cd frontend
npm install
Copy-Item .env.example .env
npm run dev
```

Frontend: `http://localhost:5173`

The backend seeds a deterministic synthetic demonstration dataset on first run. Delete `backend/medistock.db` to reset it.

## Configuration

Backend `.env`:

```env
DATABASE_URL=sqlite:///./medistock.db
CORS_ORIGINS=http://localhost:5173
GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.5-flash
API_AUTH_TOKEN=
```

Frontend `.env`:

```env
VITE_API_BASE_URL=http://localhost:8000/api
```

Never commit `.env` files or API keys. Gemini is optional. If `GEMINI_API_KEY` is absent or the provider is unavailable, the application returns a deterministic explanation generated from verified engine results.

## Decision logic and assumptions

### Stockout risk

The engine calculates a recent average daily consumption (default 14-day window), then:

`days_of_cover = usable_stock / forecast_daily_demand`

`required_cover = supplier_lead_time_days + safety_buffer_days`

A facility-medicine pair is marked at risk when days of cover is below required cover. Risk bands are transparent rules, not clinical severity scores. A zero/near-zero demand value is handled explicitly.

### Usable stock

Expired batches are excluded. Batches that expire before the expected replenishment/transfer arrival are not counted as usable for that action. The prototype does not infer product equivalence or substitute medicines.

### Expiry risk

For each batch, expected consumption before expiry is estimated from recent daily consumption. A batch is flagged when its remaining quantity is likely to exceed expected consumption before expiry or when it is within the configurable 30-day warning window. This is an estimate, not a guarantee of waste.

### Redistribution

A proposal is generated only when:
- the receiver has a predicted shortage;
- the donor has stock above its safety-stock floor;
- the proposed batch remains unexpired through the estimated transit period plus a configurable buffer;
- the transfer does not exceed the receiver's estimated shortage gap.

The engine ranks feasible options by arrival time and expiry proximity. It does not book transport or execute transfers. Human approval is mandatory.

### Procurement

The suggested purchase quantity is:

`max(0, forecast demand over lead time + safety stock - usable on-hand - confirmed inbound - feasible proposed transfer inbound)`

The result is rounded up to whole units. The demonstration assumes quantities are expressed in a consistent unit for each medicine.

### Synthetic data

The seeded dataset is fictional and intended only for software demonstration. Facility names, stock, consumption and lead times are not real healthcare records.

## API overview

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Service health |
| GET | `/api/summary` | Dashboard KPIs |
| GET | `/api/facilities` | Facility list |
| GET | `/api/medicines` | Medicine catalogue |
| GET | `/api/inventory` | Facility inventory and batches |
| GET | `/api/stockout-risks` | Stockout analysis |
| GET | `/api/expiry-risks` | Batch expiry analysis |
| GET | `/api/redistribution` | Feasible transfer proposals |
| GET | `/api/procurement` | Purchase recommendations |
| GET | `/api/trends` | Historical daily consumption trends (`days` 7–30, optional `facility_id`) |
| GET | `/api/assistant/insights` | Decision summary |
| POST | `/api/simulate` | What-if demand/delivery simulation |
| POST | `/api/transfers/{id}/decision` | Approve/reject a proposal |

Full schemas are available at `/docs`.

## Testing

```powershell
cd backend
pytest -q
```

Tests cover stockout calculations, donor safety-stock constraints, expiry-aware transfer eligibility, procurement arithmetic and API health/summary.

## Deployment

### Backend on Render
1. Push this repository to a **public, single-branch GitHub repository**.
2. Create a Render Web Service using the repository.
3. Set Root Directory to `backend`.
4. Build command: `pip install -r requirements.txt`
5. Start command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
6. Set environment variables: `CORS_ORIGINS=https://YOUR-VERCEL-DOMAIN`, `API_AUTH_TOKEN` (a strong random secret to protect `POST /api/transfers/{id}/decision`), and optionally `GEMINI_API_KEY`.
7. For persistent production data, configure a managed PostgreSQL database and set `DATABASE_URL` accordingly. Render's ephemeral filesystem may reset SQLite data.

### Frontend on Vercel
1. Import the same repository into Vercel.
2. Set Root Directory to `frontend`.
3. Framework preset: Vite.
4. Set `VITE_API_BASE_URL=https://YOUR-RENDER-SERVICE.onrender.com/api`.
5. Deploy and update backend `CORS_ORIGINS` with the deployed frontend origin.

Do not claim the deployment is live until both services have been deployed and tested.

## Security and limitations

- Pydantic validates request payloads and quantity bounds.
- CORS origins are configurable.
- Secrets are read from environment variables and `.env` is gitignored.
- Setting `API_AUTH_TOKEN` enforces `Authorization: Bearer <token>` or `X-API-Key: <token>` authentication on `POST /api/transfers/{id}/decision` (when unset, local demo mode remains open). Never embed `API_AUTH_TOKEN` in frontend `VITE_*` variables; enter the session-only reviewer token in the UI's **Decision & auth guide** dialog when backend auth is enabled.
- No real patient data is collected or stored.
- Demo transfer approvals are simulated state changes, not real-world fulfilment.
- For production, add identity-provider authentication, facility-scoped RBAC, audit logging, encryption at rest/in transit, database migrations, rate limiting, backups, monitoring and formal clinical/pharmacy governance.
- Forecasting is intentionally transparent and uses a recent-consumption baseline. Real deployment should validate seasonal/time-series models against local historical data and monitor forecast error.

## Repository hygiene

Keep the public GitHub repository under the competition's 10 MB limit. Do not commit virtual environments, `node_modules`, databases, build output, secrets or generated logs. Keep a single branch as required by the competition.

## License

Educational demonstration. Adapt and review before any operational use.
