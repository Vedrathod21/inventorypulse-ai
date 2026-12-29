# InventoryPulse AI

**Cloud Dynasty** · *Beyond Boundaries. Beyond Time.*

Continuous Shadow AI discovery, audit-ready AI system register, deterministic risk intelligence, governance workflows, multi-framework compliance mapping, configurable policies, scheduled monitoring & alerts, governance maturity & relationship graph, vendor risk management, incident tracking, live GitHub repository scanning, and durable SQLite persistence.

## Quick Start (Local)

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.
- **Open preview mode (default)**: `ENABLE_AUTH` defaults to `false` so the workspace opens immediately with seeded demo data (when `SEED_DEMO=true`). The temporarily parked first-run **Claim Workspace Admin** setup gate and full RBAC instructions live in [`futureroadmap.md`](futureroadmap.md).
- **Production / RBAC mode**: Set `ENABLE_AUTH=true` (and optionally `ADMIN_PASSCODE`) before exposing this instance to external users.

Interactive API documentation is served at `http://localhost:3000/docs` (`/openapi.json`).

## Docker Deployment

```bash
# Default persistent SQLite runtime (./data:/app/data)
docker compose up --build -d

# Optional standalone PostgreSQL reference database profile
docker compose --profile postgres up -d
```

## Persistence & Versioned Migrations

- **Runtime engine**: Node.js 22 built-in `node:sqlite` (`WAL` mode, foreign keys enabled) stored at `DB_PATH` (default `./data/inventorypulse.db`).
- **Migrations (`src/db/database.ts`)**: Applied automatically on startup and tracked in `schema_migrations`:
  1. `001_initial_inventory`
  2. `002_governance_vendors_incidents_audit`
  3. `003_auth_rbac_users_sessions`
  4. `004_policies_scheduler_alerts`
- **PostgreSQL reference DDL**: Kept in parity at `db/migrations/postgres/001_schema.sql` for future hosted PostgreSQL deployments.

## Discovery Connectors: Live vs. Simulated

- **Live GitHub Connector (`github_live`)**: Triggered from **Discovery & Connectors → Scan GitHub Repo** or `POST /connectors/github/scan`. Scans up to 15 manifest files (`package.json`, `requirements.txt`, `pyproject.toml`, `go.mod`, `Dockerfile`, `.env.example`, etc.) for 15 AI SDK patterns with confidence scores and file-path evidence. Returns `503` when `GITHUB_TOKEN` and `GITHUB_REPO` are unset (never fabricates live results).
- **Simulated Demo Adapters**: `code_scan`, `saas_scan`, and `api_telemetry` are explicitly labeled as simulated adapters for demo and testing workflows.
- **Custom Signal Ingestion**: `POST /discovery/ingest` accepts structured JSON signals from external CI pipelines, SSO exports, or API gateways.

## Environment Variables

See `.env.example`:
- `PORT` (default `3000`)
- `HOST` (default `0.0.0.0`)
- `DB_PATH` (default `./data/inventorypulse.db`)
- `SEED_DEMO` (`true` to seed demo records on an empty DB)
- `ENABLE_AUTH` (default `false` open preview; set `true` to enable RBAC auth gate)
- `ADMIN_PASSCODE` (optional server-side admin override when `ENABLE_AUTH=true`)
- `GITHUB_TOKEN`, `GITHUB_REPO`, `GITHUB_BRANCH` (optional credentials for live GitHub scanning)

## Testing & Verification

```bash
npm test
npm run lint
npm run build
```

## Key Documentation

- [`docs/MASTER_DELIVERY_REPORT.md`](docs/MASTER_DELIVERY_REPORT.md) — Consolidated CD-UAMMPI&EO architecture, audit, scenario analysis, and delivery report.
- [`docs/ARCHITECTURE_AUDIT.md`](docs/ARCHITECTURE_AUDIT.md) — Technical audit, live-vs-simulated matrix, and roadmap.
- [`CHANGELOG.md`](CHANGELOG.md) — Version history from v1.0 through v2.2.
- [`futureroadmap.md`](futureroadmap.md) — Parked auth setup gate and multi-phase enterprise roadmap.
