# MediStock AI

**Predict medicine shortages before they happen. Redistribute safely. Reduce avoidable expiry.**

MediStock AI is an enterprise healthcare supply-chain intelligence platform built for **Google Prompt Wars**. It combines deterministic inventory forecasting, batch-expiry tracking, constrained inter-facility redistribution, net procurement planning, role-based access control, and optional Gemini-powered decision explanations.

> **Important (Synthetic-Data Disclosure):** This platform is a decision-support demonstration using synthetic facility, inventory, batch expiry, and consumption data. It does **not** connect to live hospital EHR/ERP systems, does **not** store real patient data, and does **not** automatically execute medicine transfers or purchases. All operational proposals require review and approval by authorised personnel.

---

## Problem Statement

Healthcare facilities frequently experience simultaneous **medicine stockouts** in high-demand clinics and **avoidable expiry waste** in nearby facilities due to fragmented visibility, manual spreadsheets, and reactive ordering. MediStock AI solves this by:

1. **Predicting stockouts early** using blended recent consumption velocity, usable (non-expired) batch stock, supplier lead time, and safety buffers.
2. **Detecting expiry risk** at the batch level by comparing remaining batch quantities against expected consumption before expiry.
3. **Proposing safe redistribution** between facilities while preserving donor safety-stock floors, preventing batch double-allocation, and validating transit and expiry buffers.
4. **Computing net procurement** after accounting for usable stock, confirmed inbound orders, and feasible proposed transfers.
5. **Providing explainable decision intelligence** with structured supporting metrics, operational constraints, and optional Gemini summaries.

---

## Key Features

- **Enterprise Authentication & Session Security**: Admin-provisioned accounts, Argon2id password hashing (`argon2-cffi`), PyJWT (`HS256`), `HttpOnly` session cookies backed by server-side `UserSession` (`jti`) revocation, CSRF double-submit protection (`X-CSRF-Token`), and login rate limiting.
- **Role-Based Access Control (RBAC) & Facility Isolation**: Database-enforced scoping for **Admin**, **Hospital Manager**, and **Staff** roles across all APIs.
- **Admin User Management**: Searchable, filterable user directory with account creation, role/facility assignment, and activation/deactivation with immediate session revocation.
- **Historical Consumption Trends (`/api/trends`)**: Continuous date-range aggregation distinguishing confirmed zero consumption from missing data.
- **Explainable AI Decision Center**: Deterministic factor breakdowns and constraints on every recommendation, plus optional Gemini (`google-genai`) natural-language briefs.
- **What-If Resilience Simulator**: In-memory stress-testing for demand surges and supplier delays without mutating base inventory.

---

## Architecture & Technology Stack

```text
React 18 + Vite 6 + Recharts (Enterprise SaaS UI)
        |
        | HTTPS / JSON + HttpOnly Session Cookie + X-CSRF-Token
        v
FastAPI + Pydantic v2 (RBAC, Facility Isolation, Rate Limiting)
  |        |          |
  |        |          +-- Optional Gemini Explanation Service (google-genai)
  |        +------------- Deterministic Decision Engines
  |                       (stockout, expiry, redistribution, procurement, trends)
  +----------------------- SQLAlchemy 2.0 + SQLite (demo) / PostgreSQL (prod)
```

- **Backend**: Python 3.11+, FastAPI, SQLAlchemy 2.0, Pydantic v2, Argon2-CFFI, PyJWT, Uvicorn, Pytest, HTTPX.
- **Frontend**: React 18, Vite 6, Axios, Recharts, Lucide Icons, Vitest, React Testing Library.

---

## Role-Based Access Control (RBAC)

| Capability | Admin | Hospital Manager | Staff |
|---|---|---|---|
| Network-wide facility visibility | Yes | Assigned facility only | Assigned facility only |
| Inventory, Stockout, Expiry, Procurement, Trends, AI Insights | Yes | Assigned facility only | Assigned facility only |
| What-If Simulator | Network or any facility | Assigned facility only | Assigned facility only |
| Approve / Reject Redistribution Proposals | Any proposal | Proposals involving assigned facility | Read-only (`403` blocked) |
| User & Role Administration (`/api/admin/users`) | Full CRUD | Blocked (`403`) | Blocked (`403`) |

Public self-registration is disabled. All user accounts are created and managed by an administrator.

---

## Installation & Local Setup (Fresh Clone)

### 1. Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
```

Bootstrap the initial administrator account (one-time; password is hashed with Argon2id and never logged):

```powershell
python -m app.bootstrap --email admin@medistock.health --name "System Administrator"
```

Start the FastAPI server:

```powershell
uvicorn app.main:app --reload
```

- API: `http://localhost:8000`
- OpenAPI Docs: `http://localhost:8000/docs`

### 2. Frontend (new terminal)

```powershell
cd frontend
npm install
Copy-Item .env.example .env
npm run dev
```

- Frontend: `http://localhost:5173`
- Sign in with the administrator credentials created during bootstrap, then provision Hospital Manager and Staff accounts from **User management**.
- Delete `backend/medistock.db` to reset the seeded synthetic inventory dataset.

---

## Environment Configuration

### Backend (`backend/.env`)

```env
DATABASE_URL=sqlite:///./medistock.db
CORS_ORIGINS=http://localhost:5173
GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.5-flash
JWT_SECRET_KEY=
COOKIE_SECURE=false
COOKIE_SAMESITE=lax
ACCESS_TOKEN_EXPIRE_MINUTES=480
BOOTSTRAP_ADMIN_EMAIL=
BOOTSTRAP_ADMIN_PASSWORD=
BOOTSTRAP_ADMIN_NAME=System Administrator
```

### Frontend (`frontend/.env`)

```env
VITE_API_BASE_URL=http://localhost:8000/api
```

- Never commit `.env` files, database files, or API keys.
- Never embed `JWT_SECRET_KEY` or `GEMINI_API_KEY` in frontend `VITE_*` variables.
- **Credential rotation & recovery**: Rotate `JWT_SECRET_KEY` in the backend environment and restart the service to invalidate existing tokens; deactivate or update accounts via `PATCH /api/admin/users/{id}`.

---

## Testing Instructions

### Backend Tests (30 tests: engines, auth, RBAC, facility isolation, API)

```powershell
cd backend
.\.venv\Scripts\pytest.exe -v
```

### Frontend Tests & Production Build (12 tests)

```powershell
cd frontend
npm test
npm run build
```

---

## Deployment Instructions

### Backend on Render

1. Push this repository to a **public, single-branch GitHub repository**.
2. Create a Render Web Service with Root Directory set to `backend`.
3. Build command: `pip install -r requirements.txt`
4. Start command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
5. Set environment variables:
   - `CORS_ORIGINS=https://YOUR-VERCEL-DOMAIN`
   - `JWT_SECRET_KEY=<strong-random-secret>`
   - `COOKIE_SECURE=true`
   - `COOKIE_SAMESITE=none` (required for cross-origin HTTPS cookies between Vercel and Render)
   - `DATABASE_URL=<managed-postgresql-url>` (recommended for persistent storage)
   - Optional: `GEMINI_API_KEY`, `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`

### Frontend on Vercel

1. Import the repository into Vercel with Root Directory set to `frontend`.
2. Framework preset: `Vite` (Build: `npm run build`, Output: `dist`).
3. Set `VITE_API_BASE_URL=https://YOUR-RENDER-SERVICE.onrender.com/api`.
4. Deploy and verify `CORS_ORIGINS` on Render matches the deployed Vercel origin.

---

## Screenshots

> Add competition screenshots here before final submission (e.g., under `docs/screenshots/`):

- **Sign In & Enterprise Access**: `<!-- ![Login Page](docs/screenshots/login.png) -->`
- **Operations Overview & Trends**: `<!-- ![Overview Dashboard](docs/screenshots/overview.png) -->`
- **Explainable Stockout & Redistribution Review**: `<!-- ![Redistribution](docs/screenshots/redistribution.png) -->`
- **Admin User Management**: `<!-- ![Admin Users](docs/screenshots/admin-users.png) -->`

---

## License

Educational demonstration for Google Prompt Wars. Adapt and review before any operational use.
