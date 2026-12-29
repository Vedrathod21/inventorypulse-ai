# InventoryPulse AI

**Cloud Dynasty** · *Beyond Boundaries. Beyond Time.*  
**Version:** `2.6.0`

Continuous Shadow AI discovery, automated live multi-source pulses (`?mode=live`), audit-ready AI system register, deterministic risk intelligence, governance workflows, 6-framework compliance mapping (`EU AI Act`, `ISO/IEC 42001`, `NIST AI RMF`, `GDPR`, `SOC 2`, `ISO/IEC 27001`), configurable policies, scheduled monitoring & alerts, governance maturity & relationship graph, vendor risk management, incident tracking, evidence attachments, organization governance settings, multi-sheet Excel (`.xlsx`) & executive reports with SHA-256 export provenance, live code/SaaS/telemetry/GitHub/Slack/Notion connectors, online SQLite WAL hot backups, portable 15-table PostgreSQL `.sql` dumps, and transactional PostgreSQL runtime sync.

## Quick Start (Local)

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.
- **Open preview mode (default)**: `ENABLE_AUTH` defaults to `false` so the workspace opens immediately with seeded demo data (when `SEED_DEMO=true`). The temporarily parked first-run **Claim Workspace Admin** setup gate and full RBAC instructions live in [`futureroadmap.md`](futureroadmap.md).
- **Production / RBAC mode**: Set `ENABLE_AUTH=true` (and optionally `ADMIN_PASSCODE`) before exposing this instance to external users. See [`SECURITY.md`](SECURITY.md) for pre-production hardening steps.

Interactive API documentation is served at `http://localhost:3000/docs` (`/openapi.json`).

## Docker Deployment

```bash
# Default persistent SQLite runtime (./data:/app/data)
docker compose up --build -d

# Optional standalone PostgreSQL database profile
docker compose --profile postgres up -d
```

## Persistence & Versioned Migrations

- **Runtime engine**: Node.js 22 built-in `node:sqlite` (`WAL` mode, foreign keys enabled) stored at `DB_PATH` (default `./data/inventorypulse.db`).
- **Migrations (`src/db/database.ts`)**: Applied automatically on startup and tracked in `schema_migrations`:
  1. `001_initial_inventory` (`ai_systems`, `discovery_pulses`)
  2. `002_governance_vendors_incidents_audit` (`vendors`, `incidents`, `governance_decisions`, `audit_log`)
  3. `003_auth_rbac_users_sessions` (`users`, `sessions`)
  4. `004_policies_scheduler_alerts` (`governance_policies`, `scan_schedule`, `monitoring_alerts`)
  5. `005_history_exports_questionnaires` (`system_change_history`, `export_history`, `compliance_assessments`)
  6. `006_evidence_and_org_settings` (`evidence_attachments`, `organization_settings`)
- **SQLite Hot Backups & Portable PostgreSQL `.sql` Dumps**: `GET /db/sqlite/backup/download` creates a consistent `VACUUM INTO` snapshot (`.db`) while live traffic runs, and `GET /db/postgres/dump.sql` exports complete DDL + upsert SQL across all **15** tables for one-command `psql` import.
- **PostgreSQL Runtime Bridge (`src/db/postgres.ts`, `db/migrations/postgres/001_schema.sql`)**: When `DATABASE_URL` is configured, `POST /db/postgres/verify` applies the synchronized PostgreSQL DDL and `POST /db/postgres/sync` transactionally upserts all **15** tables from SQLite WAL into PostgreSQL (returns honest `503` when `DATABASE_URL` is unset).

## Discovery Connectors: Live vs. Simulated

- **Live Multi-Source Pulse (`POST /pulse?mode=live`)**: Orchestrates workspace code scanning (`code_local_live`), optional `github_live`, workspace-contained `SAAS_CATALOG_PATH`, live Slack/Notion API discovery (`slack_live`, `notion_live`), and `TELEMETRY_LOG_PATH`, returning explicit per-stream live/unconfigured status (`GET /connectors/diagnostics` inspects readiness without exposing secrets).
- **Live Local Code Scanner (`code_local_live`, `POST /connectors/code/scan-local`)**: Scans project files and dependency manifests under `CODE_SCAN_ROOT` (strict path-containment check) for 16 AI SDK signatures with line-level evidence.
- **Live SaaS Catalog & Slack/Notion Discovery (`saas_catalog_live`, `slack_live`, `notion_live`)**: Analyzes exported CSV/JSON SSO or procurement lists (`POST /connectors/saas/import`) against 17 embedded-AI SaaS products; connects to Slack (`auth.test` + `team.integrationLogs`) and Notion (`users/me` + `v1/search`) when `SLACK_BOT_TOKEN` / `NOTION_TOKEN` are set.
- **Live API Gateway Log Analyzer (`telemetry_log_live`, `POST /connectors/telemetry/scan`)**: Parses JSONL, Envoy, Kong, or proxy logs to identify 15 AI provider endpoints, hit counts, and model names.
- **Live GitHub Connector (`github_live`, `POST /connectors/github/scan`)**: Scans up to 15 repository manifest files over GitHub REST API. Returns `503` when `GITHUB_TOKEN` and `GITHUB_REPO` are unset (never fabricates live results).
- **Simulated Demo Adapters**: `code_scan`, `saas_scan`, and `api_telemetry` (`POST /pulse` or `POST /pulse?mode=demo`) are explicitly labeled as simulated adapters for demo and testing workflows.
- **Custom Signal Ingestion**: `POST /discovery/ingest` accepts structured JSON signals from external CI pipelines, SSO exports, or API gateways.

## Environment Variables

See `.env.example`:
- `PORT` (default `3000`), `HOST` (default `0.0.0.0`)
- `DB_PATH` (default `./data/inventorypulse.db`)
- `DATABASE_URL` (optional PostgreSQL connection string for `/db/postgres/verify` & `/db/postgres/sync`)
- `SEED_DEMO` (`true` to seed demo records on an empty DB)
- `ENABLE_AUTH` (default `false` open preview; set `true` to enable RBAC auth gate)
- `ADMIN_PASSCODE` (optional server-side admin override when `ENABLE_AUTH=true`)
- `CODE_SCAN_ROOT`, `SAAS_CATALOG_PATH`, `TELEMETRY_LOG_PATH`, `LIVE_SCHEDULER` (optional live pulse automation settings)
- `GITHUB_TOKEN`, `GITHUB_REPO`, `GITHUB_BRANCH` (optional credentials for live GitHub scanning)
- `SLACK_BOT_TOKEN`, `NOTION_TOKEN` (optional credentials for live Slack/Notion discovery)

## Testing & Verification

```bash
npm test
npm run lint
npm run build
```

## Key Documentation

- [`SECURITY.md`](SECURITY.md) — Implemented security controls, secret-redaction guarantees, and pre-production hardening checklist.
- [`docs/INTEGRATIONS.md`](docs/INTEGRATIONS.md) — Setup guide for live, credentialed, and simulated connectors plus PostgreSQL sync.
- [`docs/ARCHITECTURE_AUDIT.md`](docs/ARCHITECTURE_AUDIT.md) — Technical audit, prioritized roadmap status, and honest boundaries.
- [`docs/CD_UAMMPIEO_V25_EVOLUTION_REPORT.md`](docs/CD_UAMMPIEO_V25_EVOLUTION_REPORT.md) — Consolidated v2.5.0 evolution report.
- [`docs/INFINITY_DYNASTY_REPORT.md`](docs/INFINITY_DYNASTY_REPORT.md) — v2.4.0 governance & provenance report.
- [`CHANGELOG.md`](CHANGELOG.md) — Version history from v1.0 through v2.5.0.
- [`futureroadmap.md`](futureroadmap.md) — Parked auth setup gate and multi-phase enterprise roadmap.
