# InventoryPulse AI — Technical Audit & Enterprise Architecture

**Brand:** Cloud Dynasty · *Beyond Boundaries. Beyond Time.*  
**Version:** 2.2.0  
**Runtime:** Node.js 22 + Express 4 + TypeScript 5 + SQLite (`node:sqlite` WAL)

---

## 1. Current Architecture & Preserved Foundation

- **Canonical Domain Model (`src/models.ts`)**: `AISystem`, `RiskLevel`, `SystemStatus`, `DiscoverySource`, `DiscoveryResult`, `InventorySnapshot`, and `PulseReport` preserved from the original Python import.
- **Deduplication & Workflow Logic (`src/service.ts`)**: Case-insensitive merge-by-name deduplication, Shadow AI triage, audit lifecycle (`markAudited`), risk overrides, and audit-ready JSON/CSV exports.
- **Durable Embedded Persistence (`src/db/database.ts`)**: SQLite via Node.js 22 built-in `node:sqlite` (`WAL` mode, foreign keys enabled, `busy_timeout = 5000`) with transactional versioned migrations tracked in `schema_migrations`:
  1. `001_initial_inventory` (`ai_systems`, `pulse_reports`, `connector_runs`)
  2. `002_governance_vendors_incidents_audit` (`vendors`, `incidents`, `governance_decisions`, `audit_log`)
  3. `003_auth_rbac_users_sessions` (`users`, `sessions`)
  4. `004_policies_scheduler_alerts` (`governance_policies`, `scan_schedule`, `monitoring_alerts`)
- **PostgreSQL Reference Schema (`db/migrations/postgres/001_schema.sql`)**: Standalone DDL kept in exact parity with migrations `001`–`004` for future deployments on a hosted PostgreSQL instance.
- **Security Controls (`server.ts`, `src/auth.ts`, `src/connectors/github.ts`)**:
  - HTTP baseline headers (`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`), same-origin CORS, disabled `x-powered-by`, safe global error handler.
  - Sliding-window rate limiting on mutating routes and stricter buckets for auth endpoints.
  - Parameterized SQL queries throughout all repositories and services.
  - CSV formula-injection neutralization on `/audit/export.csv`.
  - Safe DOM rendering across `public/app.js` using `el()`, `textContent`, and `createElementNS` (no raw HTML injection).
  - Strict GitHub repository/branch input validation and host restriction (`https://api.github.com/repos/...` only).
  - RBAC (`admin`, `governor`, `auditor`, `viewer`) with salted `scrypt` password hashing and SHA-256 session digests — **currently gated behind `ENABLE_AUTH=true`** (defaults to `false` open preview per `futureroadmap.md`).

---

## 2. Roadmap & Implementation Status

| Priority | Capability | Status |
| --- | --- | --- |
| **P0** | Durable SQLite WAL persistence + versioned SQL migrations (`001`–`004`) | **Implemented** |
| **P0** | Security headers, rate limiting, parameterized SQL, formula-safe CSV, safe DOM rendering | **Implemented** |
| **P0** | Immutable operational audit trail (`/audit-log`) | **Implemented** |
| **P0** | RBAC authentication & one-time admin setup (`src/auth.ts`) | **Implemented (disabled by default via `ENABLE_AUTH=false`)** |
| **P0** | External hosted PostgreSQL runtime driver & multi-tenant org isolation | **Reference DDL ready (`db/migrations/postgres/001_schema.sql`); not connected** |
| **P1** | Deterministic Risk Intelligence Engine (`src/riskEngine.ts`) | **Implemented** |
| **P1** | Multi-framework compliance mapping (`EU AI Act`, `ISO/IEC 42001`, `NIST AI RMF`, `GDPR`) | **Implemented** |
| **P1** | Governance Decision workflow, Vendor AI Risk Register, Incident Management | **Implemented** |
| **P1** | Configurable Governance Policies & live violation detection (`src/policies.ts`) | **Implemented** |
| **P1** | Live GitHub Repository Manifest Scanner (`src/connectors/github.ts`) | **Implemented (requires `GITHUB_TOKEN` + `GITHUB_REPO` secrets)** |
| **P1** | Enterprise Dual-Theme UI + SVG Relationship Graph + Containerization (`Dockerfile`) | **Implemented** |
| **P2** | Background scan scheduler, retries & auto-resolving monitoring alerts (`src/scheduler.ts`) | **Implemented** |
| **P2** | Governance Maturity Index & deterministic live-data Q&A (`src/intelligence.ts`) | **Implemented** |
| **P2** | Live GitLab, Bitbucket, AWS/Azure/GCP, Slack/Notion/Salesforce connectors | **Planned (see `futureroadmap.md`)** |
| **P2** | External Slack / Email / Webhook alert dispatch & distributed job queue | **Planned** |
| **P3** | Enterprise SSO (OIDC/SAML), multi-tenancy, anomaly ML, server-side PDF/DOCX exports | **Planned** |

---

## 3. Live vs. Simulated Transparency

- **Live in-app (backed by SQLite)**: AI System Register CRUD, bulk remediation, Risk Intelligence scoring, Compliance mapping, Governance decisions, Vendor profiles, Incident tracking, Immutable audit log, Configurable Policies & violations, Background Scheduler & Alerts, Maturity Index, Relationship Graph, Deterministic Q&A, Natural-language search, JSON/CSV/print exports, JSON import.
- **Live external connector (unconfigured by default)**: `github_live` (`POST /connectors/github/scan`). Returns `503` until `GITHUB_TOKEN` and `GITHUB_REPO` are provided in server env. Never fabricates live findings.
- **Simulated demo adapters (explicitly labeled)**: Default `code_scan`, `saas_scan`, and `api_telemetry` pulse generators.

---

## 4. Known Limitations & Disclaimers

1. **Open Preview Default**: `ENABLE_AUTH` defaults to `false` so reviewers can explore immediately. Before production or untrusted network exposure, set `ENABLE_AUTH=true` and optionally `ADMIN_PASSCODE` (see `futureroadmap.md`).
2. **Embedded Database Scope**: SQLite WAL is single-node durable storage suited for small/medium teams and previews. Multi-replica horizontal scaling requires attaching a hosted PostgreSQL service.
3. **Single-Process Scheduler**: `MonitoringScheduler` runs inside the Node process using `setInterval`; multi-replica deployments should externalize scheduling to a dedicated worker/queue to avoid duplicate runs.
4. **No Legal Certification**: Automated risk scores, maturity tiers, and compliance mappings are internal traceability aids and **do not** constitute legal advice or regulatory certification.
5. **Existing Binary Specs vs. New Report**: Original `/docs/InventoryPulse_AI_CloudDynasty_Product_Spec.docx` and `.pdf` are preserved untouched. New architectural deliverables (`MASTER_DELIVERY_REPORT.md`, `CHANGELOG.md`) are delivered in Markdown.
