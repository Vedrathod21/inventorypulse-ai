# Security Policy — InventoryPulse AI

**Product:** InventoryPulse AI  
**Brand:** Cloud Dynasty · *Beyond Boundaries. Beyond Time.*  
**Version:** `2.4.0`

> **Transparency Notice:** This document describes security controls implemented in the codebase as of `v2.4.0`. InventoryPulse AI does **not** claim external security certification (such as SOC 2 Type II or ISO/IEC 27001 certification). Compliance framework modules support internal readiness tracking only.

---

## 1. Implemented Security Controls

| Area | Control | Location |
| --- | --- | --- |
| **Password Hashing** | Per-user random salt + Node.js `crypto.scryptSync` with constant-time `timingSafeEqual` verification | `src/auth.ts` |
| **Session Tokens** | Opaque random bearer tokens stored exclusively as SHA-256 digests (`sessions.token_hash`) | `src/auth.ts` |
| **Role-Based Access Control (RBAC)** | 4 roles (`admin`, `governor`, `auditor`, `viewer`) enforced on protected routes when `ENABLE_AUTH=true` | `server.ts`, `src/auth.ts` |
| **Input & Query Safety** | Parameterized SQL statements across SQLite (`node:sqlite`) and PostgreSQL (`pg`) — zero interpolated SQL | `src/repository.ts`, `src/enterprise.ts`, `src/db/postgres.ts` |
| **Path Traversal Prevention** | Local code scanner strictly enforces containment within `CODE_SCAN_ROOT` | `src/connectors/localCode.ts` |
| **SSRF Protection** | GitHub connector validates `owner/repo` and branch patterns and calls only `https://api.github.com/repos/...` | `src/connectors/github.ts` |
| **XSS Prevention** | Frontend UI renders dynamic data via `document.createElement`, `createElementNS`, and `textContent` (no `innerHTML`) | `public/app.js` |
| **CSV Formula Injection Defense** | Prefixes dangerous leading characters (`=`, `+`, `-`, `@`, tab, CR) on CSV export | `src/service.ts` |
| **Export Integrity** | Computes SHA-256 digest (`X-Export-SHA256`) and logs provenance in `export_history` for downloads | `server.ts`, `src/enterprise.ts` |
| **Secret-Redacting Logging** | Structured JSON logger scrubs credentials, bearer tokens, API keys, and Postgres DSN passwords before stdout/stderr | `src/logger.ts` |
| **Safe Error Handling** | Global Express error middleware logs redacted diagnostics server-side and returns generic `500` JSON | `server.ts` |
| **Rate Limiting** | In-memory write and authentication rate limiters mitigate brute-force and burst abuse | `server.ts` |
| **Security Headers** | Sets `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and frame/script safeguards | `server.ts` |

---

## 2. Open Preview Default (`ENABLE_AUTH=false`)

Per explicit workspace configuration, authentication defaults to **`ENABLE_AUTH=false`** so evaluators can inspect the platform immediately without hitting the first-run **Claim Workspace Admin** setup gate (parked in `futureroadmap.md`).

**Do NOT expose an `ENABLE_AUTH=false` instance directly to the public internet.**

---

## 3. Pre-Production Hardening Checklist

Before deploying InventoryPulse AI with live enterprise data:

1. **Enable Authentication & RBAC**: Set `ENABLE_AUTH=true` and immediately claim the initial admin account (or provision `ADMIN_PASSCODE`).
2. **Terminate TLS**: Run behind a reverse proxy (HTTPS only) with HSTS and strict `ALLOWED_ORIGINS`.
3. **Attach Managed PostgreSQL**: Configure `DATABASE_URL` with `sslmode=require`, run `POST /db/postgres/verify`, and sync existing SQLite records via `POST /db/postgres/sync`.
4. **Scope Integration Secrets**: Provide read-only tokens via environment variables only (`GITHUB_TOKEN`, `SLACK_BOT_TOKEN`, `NOTION_TOKEN`). Never commit secrets into the repository.
5. **Centralize Logs & Alerts**: Ship structured JSON stdout logs from `src/logger.ts` to your SIEM / log platform and verify backup retention for SQLite WAL or PostgreSQL.
6. **External Security Review**: Perform dependency scanning (`npm audit`), SAST, and independent penetration testing prior to production cutover.

---

## 4. Reporting Security Issues

If you discover a vulnerability in your deployment:
- Avoid posting live tokens, credentials, or production payloads in public issue trackers.
- Rotate any potentially exposed secrets (`DATABASE_URL`, `GITHUB_TOKEN`, `SLACK_BOT_TOKEN`, `NOTION_TOKEN`, `ADMIN_PASSCODE`) immediately.
- Review `audit_log` and `export_history` tables for anomalous access or data exfiltration.
