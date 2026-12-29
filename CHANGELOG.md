# Changelog — InventoryPulse AI

**Brand:** Cloud Dynasty · *Beyond Boundaries. Beyond Time.*

All notable changes to the InventoryPulse AI platform are documented in this file.

## [2.6.0] — Live Multi-Source Discovery Pulses, Slack/Notion Workspace Discovery, Online SQLite Backups & Portable PostgreSQL SQL Dumps

### Added
- **Live Pulse Orchestrator (`src/connectors/livePulse.ts`, `POST /pulse?mode=live`, `POST /scheduler/run-now?mode=live`)**: Executes real live connectors (`code_local_live`, optional `github_live`, workspace-contained `SAAS_CATALOG_PATH`, live Slack/Notion API discovery, and workspace-contained `TELEMETRY_LOG_PATH`), reports honest per-stream statuses (`ran_live`, `unconfigured`, `skipped`, `error`), and preserves explicit `mode=demo` backward compatibility (`LIVE_SCHEDULER=true` enables live mode for automatic background scans).
- **Live Slack & Notion Workspace AI Discovery (`src/connectors/saasCatalog.ts`, `slack_live`, `notion_live`)**: Upgraded beyond auth pings (`discoverLiveSaasFromApis`) to query `auth.test` + `team.integrationLogs` (Slack) and `users/me` + `POST /v1/search` (Notion) when `SLACK_BOT_TOKEN` or `NOTION_TOKEN` are provided, surfacing discovered SaaS AI systems with evidence.
- **Secret-Safe Connector & Storage Diagnostics (`GET /connectors/diagnostics`)**: Reports boolean readiness across SQLite WAL, PostgreSQL (`DATABASE_URL` host/db/SSL only), GitHub, Slack, Notion, `SAAS_CATALOG_PATH`, `TELEMETRY_LOG_PATH`, and `CODE_SCAN_ROOT` without ever exposing tokens or connection secrets.
- **Consistent Online SQLite Hot Backup (`src/db/database.ts`, `GET /db/sqlite/backup/download`)**: Uses SQLite `VACUUM INTO` to stream a consistent `.db` snapshot safely alongside active WAL traffic, returning a SHA-256 checksum header (`X-Export-SHA256`) and recording export provenance.
- **Portable 15-Table PostgreSQL `.sql` Dump (`src/db/postgres.ts`, `GET /db/postgres/dump.sql`)**: Generates an idempotent PostgreSQL DDL + transactional `INSERT ... ON CONFLICT` `.sql` migration file covering all 15 domain tables so teams can migrate into any managed PostgreSQL database before `DATABASE_URL` is attached.
- **UI**: Added a **Live Connectors vs. Demo Adapters** execution mode selector and per-stream status feedback in **Discovery & Connectors → Run Discovery Pulse**, plus **Backup SQLite (.db)** and **Download Postgres .sql Dump** actions in **Audit & Exports**.

## [2.5.0] — Multi-Sheet Excel Exports, Executive Reports, Evidence Attachments, Org Settings & Paginated Queries

### Added
- **Database Migration 6 (`006_evidence_and_org_settings`)**: Added `evidence_attachments` and `organization_settings` tables in SQLite (`src/db/database.ts`), synchronized PostgreSQL DDL (`db/migrations/postgres/001_schema.sql`), and expanded `syncSqliteToPostgres` (`src/db/postgres.ts`) to sync all **15** domain tables transactionally.
- **Multi-Sheet Excel Audit Workbook (`src/reports.ts`, `GET /audit/export.xlsx`)**: Generates a real formula-safe `.xlsx` workbook via `exceljs` containing 7 structured sheets (**Executive Summary**, **AI Systems**, **Compliance Readiness**, **Vendors**, **Incidents**, **Questionnaires**, **Evidence Attachments**) with `X-Export-SHA256` provenance tracking.
- **Deterministic Executive Governance Report (`GET /reports/executive`)**: Consolidates live KPIs, shadow AI ratio, governance maturity score, 6 compliance framework scores, top risk systems, and prioritized remediation recommendations (`?download=1` records provenance).
- **Evidence Attachments (`GET / POST /evidence`, `DELETE /evidence/:id`)**: Links external `http://` / `https://` URLs (blocks `javascript:` / `data:` schemes), document refs, or ticket IDs to systems, vendors, incidents, or compliance controls; surfaced inside the AI system detail drawer.
- **Organization Governance Settings (`GET / PATCH /organization/settings`)**: Persists workspace name, environment label, default compliance framework, AI Governance Officer contact, review cycle days (`7–365`), and audit retention days (`30–3650`).
- **Server-Side Filtering, Sorting & Pagination**: Extended `GET /systems` (backward-compatible array + `X-Total-Count` header) and added `GET /systems/query` (`{ items, total, limit, offset, has_more }`) supporting `search`, `risk_level`, `department`, `vendor`, `source`, `sort_by`, `sort_dir`, `limit`, and `offset`.
- **UI & Docs**: Added **Download Excel** and **Executive JSON** actions in **Audit & Exports**, **Evidence Attachments** in the system drawer, **Organization Governance Settings** in **Policies & Monitoring**, bumped OpenAPI spec to `2.5.0`, and published `docs/CD_UAMMPIEO_V25_EVOLUTION_REPORT.md`.

### Preserved
- Default open preview mode (`ENABLE_AUTH=false`), all prior REST contracts, dual-theme safe-DOM rendering, and existing `/docs/*.docx` / `.pdf` specs remain intact.

## [2.4.0] — Provenance History, SOC 2 / ISO 27001, Questionnaires & Secret-Redacting Telemetry

### Added
- **Database Migration 5 (`005_history_exports_questionnaires`)**: Added `system_change_history`, `export_history`, and `compliance_assessments` tables + indexes in SQLite (`src/db/database.ts`), synchronized PostgreSQL DDL (`db/migrations/postgres/001_schema.sql`), and expanded `syncSqliteToPostgres` (`src/db/postgres.ts`) to sync all **13** domain tables transactionally.
- **System Change & Risk History**: Automatically records timestamped metadata updates, audits, human risk overrides, and governance decisions (`GET /systems/:system_id/history`), surfaced inside the AI system detail drawer.
- **Export Provenance History & SHA-256 Checksums**: Computes SHA-256 digests (`X-Export-SHA256` header) for JSON (`GET /audit/export`) and CSV (`GET /audit/export.csv`) downloads, skipping history writes on `?preview=1`. Exposes `GET /exports/history` and an **Export Provenance History** panel in **Audit & Exports**.
- **SOC 2 & ISO/IEC 27001 Readiness Mapping**: Extended `buildComplianceEvaluations` (`src/enterprise.ts`) with **SOC 2 (Trust Services, v2022)** and **ISO/IEC 27001 (v2022)** alongside EU AI Act, ISO/IEC 42001, NIST AI RMF, and GDPR (6 frameworks total).
- **Compliance Assessment Questionnaires**: Durable framework-scoped questionnaire API (`GET / POST /compliance/questionnaires`) and interactive **Assessment Questionnaire** panel in **Governance & Compliance**.
- **Structured Secret-Redacting Logger (`src/logger.ts`)**: JSON structured logs for server startup and error handling with automatic redaction of sensitive keys (`password`, `token`, `authorization`, `cookie`, `secret`, `database_url`, `github_token`, `slack_bot_token`, `notion_token`, `admin_passcode`, `api_key`) and PostgreSQL connection-string credentials.
- **Enterprise Governance Docs**: Added `SECURITY.md`, `docs/INTEGRATIONS.md`, and `docs/INFINITY_DYNASTY_REPORT.md` (OpenAPI spec bumped to `2.4.0`).

### Preserved
- Default open preview mode (`ENABLE_AUTH=false`) remains active; first-run admin setup remains parked in `futureroadmap.md`.
- Existing REST API contracts, merge-by-name deduplication, dual-theme UI, and original `/docs/*.docx` / `.pdf` specs remain intact.

## [2.3.0] — Live Discovery Workbench & PostgreSQL Runtime Bridge

### Added
- **PostgreSQL Runtime Adapter & Zero-Loss Sync (`src/db/postgres.ts`, `pg` driver)**: Added `GET /db/status`, `POST /db/postgres/verify`, and `POST /db/postgres/sync` to verify connectivity, apply `db/migrations/postgres/001_schema.sql`, and transactionally upsert all 10 domain tables from SQLite WAL into PostgreSQL when `DATABASE_URL` is provided (returns honest `503` when unconfigured; credentials are never logged or returned).
- **Live Local Workspace Code Scanner (`src/connectors/localCode.ts`)**: Scans actual project files and dependency manifests under `CODE_SCAN_ROOT` (defaults to workspace root, strict directory-containment check) for 16 AI SDK signatures with line-level evidence (`POST /connectors/code/scan-local`).
- **Live SaaS SSO / Procurement Catalog Analyzer (`src/connectors/saasCatalog.ts`)**: Parses real CSV, JSON, or newline vendor lists against 17 known embedded-AI SaaS products (`POST /connectors/saas/import`), plus optional credential checks for Slack and Notion (`POST /connectors/saas/probe-live`).
- **Live API Gateway Log Analyzer (`src/connectors/apiTelemetry.ts`)**: Parses real JSONL, Envoy, Kong, or plain-text outbound proxy logs to detect 15 AI provider endpoints, hit counts, and model names (`POST /connectors/telemetry/scan`).
- **UI**: Added **Live Discovery Workbench** to **Discovery & Connectors** and **Database Engine & PostgreSQL Sync** to **Audit & Exports**; demo adapters are preserved and clearly separated as optional training/demo pulses.

## [2.2.0] — Continuous Monitoring, Live GitHub Connector & Governance Intelligence

### Added
- **Live GitHub Repository Connector (`src/connectors/github.ts`)**: Real GitHub REST API manifest scanner (`POST /connectors/github/scan`) inspecting up to 15 repository manifest files (`package.json`, `requirements.txt`, `pyproject.toml`, `go.mod`, `Dockerfile`, `.env.example`, etc.) for 15 AI SDK patterns with confidence scores and file-path evidence. Strictly validates `owner/repo` and branch inputs, targets `https://api.github.com/repos/...` only, and returns honest `503` when `GITHUB_TOKEN`/`GITHUB_REPO` are unconfigured.
- **Database Migration 4 (`004_policies_scheduler_alerts`)**: Added `governance_policies`, `scan_schedule`, and `monitoring_alerts` tables in SQLite (`src/db/database.ts`) and synchronized the standalone PostgreSQL reference script (`db/migrations/postgres/001_schema.sql`).
- **Configurable Policy Engine (`src/policies.ts`)**: Pre-seeds 6 enterprise governance rules (`POL-001`–`POL-006`) covering accountable ownership, shadow AI elimination, risk classification, high-risk documentation, embedded SaaS vendor DPAs, and audit freshness. Exposes CRUD + live violation evaluation (`/policies`, `/policies/violations`).
- **Background Scan Scheduler & Alerting (`src/scheduler.ts`)**: Non-blocking configurable timer (`5–10,080` min) with retry/error tracking, manual trigger (`POST /scheduler/run-now`), auto-derived monitoring alerts (`GET /alerts`), acknowledgment (`POST /alerts/:id/acknowledge`), and automatic resolution when underlying conditions clear.
- **Governance Intelligence & Relationship Graph (`src/intelligence.ts`)**:
  - Weighted 0–100 Governance Maturity Index across 5 transparent dimensions (`GET /intelligence/maturity`).
  - Interactive Ecosystem Relationship Graph connecting systems, vendors, models, departments, and active incidents (`GET /intelligence/graph`).
  - Deterministic live-data Governance Insights Q&A (`POST /intelligence/ask`) grounded strictly in database state (no speculative LLM output).
- **UI Views**: Added **Policies & Monitoring** and **Intelligence & Graph** sidebar views, plus a **Scan GitHub Repo** action in **Discovery & Connectors**, all built with safe DOM APIs (`el()`, `textContent`, `createElementNS`) in dual Light/Dark themes.
- **Container Deployment & Docs**: Added multi-stage `Dockerfile`, `docker-compose.yml` (default SQLite volume + optional `postgres` profile), refreshed `docs/ARCHITECTURE_AUDIT.md`, updated `README.md`, bumped OpenAPI spec to `2.2.0`, and published `docs/MASTER_DELIVERY_REPORT.md`.

### Preserved
- Default open preview mode (`ENABLE_AUTH=false`) remains unchanged; the first-run Claim Workspace Admin setup screen stays parked in `futureroadmap.md` per user request.
- Existing REST API contracts, merge-by-name deduplication, CSV formula-injection neutralization, and original `/docs/*.docx` / `.pdf` specifications are preserved.

## [2.1.0] — Durable SQLite WAL Persistence & Optional RBAC

### Added
- Replaced in-memory `Map` storage with Node.js 22 native `node:sqlite` (`DatabaseSync`) in WAL mode with foreign keys enabled and transactional `schema_migrations` tracking (migrations `001`–`003`).
- Added standalone PostgreSQL reference migration kit (`db/migrations/postgres/001_schema.sql`).
- Implemented salted `scrypt` password hashing, SHA-256 session token digests, one-time first-run admin setup lock, and 4-role RBAC (`admin`, `governor`, `auditor`, `viewer`) in `src/auth.ts`.
- Gated authentication behind `ENABLE_AUTH=true` (default `false`) and documented the parked Claim Workspace Admin gate in `futureroadmap.md`.

## [2.0.0] — Enterprise Governance Platform (Phase 1)

### Added
- Deterministic Risk Intelligence Engine (`src/riskEngine.ts`) separating automated scores from human-approved risk classifications.
- Multi-framework Compliance Mapping (`EU AI Act`, `ISO/IEC 42001`, `NIST AI RMF`, `GDPR`), Governance Decision workflows, Third-Party Vendor AI Risk Register, AI Incident Management, immutable operational Audit Log, deterministic natural-language search (`/search?q=`), Custom Signal Ingestion (`/discovery/ingest`), and formula-safe CSV / printable PDF exports.
- Dual-theme (`Light` / `Dark`) enterprise dashboard UI and OpenAPI 3.0.3 documentation (`/docs`, `/openapi.json`).

## [1.0.0] — Initial Runtime Migration

### Added
- Migrated `Vedrathod21/inventorypulse-ai` (Python FastAPI + SQLite + CLI) to Node.js + Express + TypeScript while preserving canonical domain models, discovery semantics, deduplication, and API compatibility.
