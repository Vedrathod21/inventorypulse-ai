# InventoryPulse AI — Technical Audit & Enterprise Architecture

**Brand:** Cloud Dynasty · *Beyond Boundaries. Beyond Time.*  
**Version:** `2.6.0`  
**Runtime:** Node.js 22 + Express 4 + TypeScript 5 + SQLite (`node:sqlite` WAL) + `pg` sync bridge + `exceljs`

---

## 1. Current Architecture & Preserved Foundation

- **Canonical Domain Model (`src/models.ts`)**: `AISystem`, `RiskLevel`, `SystemStatus`, `DiscoverySource`, `DiscoveryResult`, `InventorySnapshot`, and `PulseReport` preserved from the original repository.
- **Deduplication, Search & Exports (`src/service.ts`, `src/reports.ts`)**: Case-insensitive merge-by-name deduplication, Shadow AI triage, audit lifecycle (`markAudited`), risk overrides, paginated server-side query (`GET /systems/query`), JSON/CSV/multi-sheet `.xlsx` exports, and deterministic Executive Governance Reports (`GET /reports/executive`) with SHA-256 export provenance (`X-Export-SHA256`).
- **Durable Embedded Persistence (`src/db/database.ts`)**: SQLite via Node.js 22 built-in `node:sqlite` (`WAL` mode, foreign keys enabled, `busy_timeout = 5000`) with 6 transactional migrations tracked in `schema_migrations`:
  1. `001_initial_inventory` (`ai_systems`, `discovery_pulses`)
  2. `002_governance_vendors_incidents_audit` (`vendors`, `incidents`, `governance_decisions`, `audit_log`)
  3. `003_auth_rbac_users_sessions` (`users`, `sessions`)
  4. `004_policies_scheduler_alerts` (`governance_policies`, `scan_schedule`, `monitoring_alerts`)
  5. `005_history_exports_questionnaires` (`system_change_history`, `export_history`, `compliance_assessments`)
  6. `006_evidence_and_org_settings` (`evidence_attachments`, `organization_settings`)
- **PostgreSQL Bridge & Synchronized Schema (`src/db/postgres.ts`, `db/migrations/postgres/001_schema.sql`)**: Synchronized PostgreSQL DDL across migrations `001`–`006` and transactional upsert sync across 15 tables when `DATABASE_URL` is provided (returns honest `503` otherwise).
- **Security Controls (`server.ts`, `src/auth.ts`, `src/logger.ts`, `src/connectors/*`)**:
  - Baseline security headers (`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`), same-origin CORS, disabled `x-powered-by`, safe global error handler, and structured secret-redacting JSON logger (`src/logger.ts`).
  - Sliding-window rate limiting on mutating routes and stricter buckets for auth endpoints.
  - Parameterized SQL queries across SQLite and PostgreSQL; strict `http://`/`https://` allowlist for evidence attachment URLs.
  - Formula-injection neutralization on CSV (`src/service.ts`) and Excel `.xlsx` (`src/reports.ts`) exports.
  - Safe DOM rendering across `public/app.js` using `el()`, `textContent`, and `createElementNS` (zero `innerHTML`).
  - Strict `CODE_SCAN_ROOT` containment for local code scans and GitHub API-only host validation (`https://api.github.com/repos/...`).
  - RBAC (`admin`, `governor`, `auditor`, `viewer`) with salted `scrypt` password hashing and SHA-256 session digests — **currently gated behind `ENABLE_AUTH=true`** (defaults to `false` open preview per `futureroadmap.md`).

---

## 2. Prioritized Roadmap & Implementation Status

| Priority | Capability | Status |
| --- | --- | --- |
| **P0** | Durable SQLite WAL persistence + 6 versioned SQL migrations (`001`–`006`) | **Implemented** |
| **P0** | Security headers, rate limiting, parameterized SQL, formula-safe CSV/Excel, safe DOM rendering, secret-redacting logger | **Implemented** |
| **P0** | Immutable operational audit trail, per-system change history & SHA-256 export provenance | **Implemented** |
| **P0** | RBAC authentication & one-time admin setup (`src/auth.ts`) | **Implemented (disabled by default via `ENABLE_AUTH=false`)** |
| **P0** | External hosted PostgreSQL runtime sync adapter (`src/db/postgres.ts`, 15 tables) | **Implemented (awaiting hosted `DATABASE_URL`)** |
| **P1** | Deterministic Risk Intelligence Engine (`src/riskEngine.ts`) | **Implemented** |
| **P1** | 6-Framework Compliance Mapping (`EU AI Act`, `ISO/IEC 42001`, `NIST AI RMF`, `GDPR`, `SOC 2`, `ISO/IEC 27001`) & Questionnaires | **Implemented** |
| **P1** | Governance Decisions, Vendor AI Risk, Incident Management, Evidence Attachments, Organization Settings | **Implemented** |
| **P1** | Multi-sheet Excel (`.xlsx`) audit workbook & Executive Governance Report (`src/reports.ts`) | **Implemented** |
| **P1** | Live Local Code Scanner, SaaS CSV/JSON Catalog Importer & API Gateway Log Analyzer | **Implemented (no external creds required)** |
| **P1** | Live GitHub Repository Scanner & Slack/Notion workspace probes | **Implemented (requires `GITHUB_TOKEN`, `SLACK_BOT_TOKEN`, `NOTION_TOKEN`)** |
| **P2** | Background scan scheduler, retries & auto-resolving monitoring alerts (`src/scheduler.ts`) | **Implemented** |
| **P2** | Governance Maturity Index, Relationship Graph & deterministic live-data Q&A (`src/intelligence.ts`) | **Implemented** |
| **P2** | Live GitLab, Bitbucket, AWS/Azure/GCP, Salesforce connectors & external alert webhooks | **Planned (`futureroadmap.md`)** |
| **P3** | Enterprise SSO (OIDC/SAML), multi-tenant row-level isolation, anomaly ML | **Planned (`futureroadmap.md`)** |

---

## 3. Live vs. Simulated Transparency

- **Live in-app (backed by SQLite WAL)**: AI System Register CRUD + paginated `/systems/query`, bulk remediation, Risk Intelligence scoring, 6-framework Compliance mapping + Assessment Questionnaires, Governance decisions, System Change History, Vendor profiles, Incident tracking, Evidence Attachments, Organization Settings, Immutable audit log, Configurable Policies & violations, Background Scheduler & Alerts, Maturity Index, Relationship Graph, Deterministic Q&A, Natural-language search, JSON/CSV/Excel/Executive/print exports + SQLite WAL hot backups (`/db/sqlite/backup/download`) + 15-table PostgreSQL `.sql` dump (`/db/postgres/dump.sql`) with SHA-256 provenance, JSON import, plus Live Multi-Source Discovery Pulses (`POST /pulse?mode=live`), Local Code Scanner, SaaS CSV/JSON Importer, and API Gateway Log Analyzer.
- **Live external integrations (unconfigured by default)**: `postgres_bridge` (`DATABASE_URL`), `github_live` (`GITHUB_TOKEN` + `GITHUB_REPO`), `slack_live` (`SLACK_BOT_TOKEN`), and `notion_live` (`NOTION_TOKEN`). Return explicit `503` / unconfigured responses when credentials are absent (status checkable via `GET /connectors/diagnostics`).
- **Simulated demo adapters (explicitly labeled)**: Default `code_scan`, `saas_scan`, and `api_telemetry` (`?mode=demo`) pulse generators.

---

## 4. Known Limitations & Disclaimers

1. **Open Preview Default**: `ENABLE_AUTH` defaults to `false` so reviewers can explore immediately. Before production or untrusted network exposure, set `ENABLE_AUTH=true` and optionally `ADMIN_PASSCODE` (see `SECURITY.md` and `futureroadmap.md`).
2. **Embedded Database Scope**: SQLite WAL is active out of the box; attach `DATABASE_URL` to enable live PostgreSQL synchronization (`POST /db/postgres/sync`).
3. **Single-Process Scheduler**: `MonitoringScheduler` runs inside the Node process using `setInterval`; multi-replica deployments should externalize scheduling to a dedicated worker/queue to avoid duplicate runs.
4. **No Legal Certification**: Automated risk scores, maturity tiers, compliance mappings, and questionnaires are internal readiness tools and **do not** constitute legal advice or external certification.
5. **Existing Binary Specs vs. Reports**: Original `/docs/InventoryPulse_AI_CloudDynasty_Product_Spec.docx` and `.pdf` are preserved untouched; `SECURITY.md`, `INTEGRATIONS.md`, `CHANGELOG.md`, `ARCHITECTURE_AUDIT.md`, and evolution reports are delivered in Markdown, while audit spreadsheets export natively as `.xlsx` and `.csv`.
