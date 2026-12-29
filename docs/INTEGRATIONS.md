# Integrations & Runtime Setup Guide — InventoryPulse AI

**Brand:** Cloud Dynasty · *Beyond Boundaries. Beyond Time.*  
**Version:** `2.4.0`

This guide documents how each connector and database bridge works, which integrations operate **live** out of the box, which require **external credentials**, and which remain labeled **simulated demo adapters**.

---

## Status Matrix

| Capability | Identifier | Status | Env Variables Required |
| --- | --- | --- | --- |
| Local Workspace Code Scanner | `code_local_live` | **Live** (no creds needed) | Optional `CODE_SCAN_ROOT` |
| SaaS SSO / Procurement Importer | `saas_catalog_live` | **Live** (CSV/JSON upload) | None |
| API Gateway Telemetry Analyzer | `telemetry_log_live` | **Live** (log paste/upload) | None |
| GitHub Repository Manifest Scanner | `github_live` | **Live when configured** (`503` otherwise) | `GITHUB_TOKEN`, `GITHUB_REPO`, optional `GITHUB_BRANCH` |
| Slack / Notion Workspace Probe | `saas_probe_live` | **Live when configured** | `SLACK_BOT_TOKEN` and/or `NOTION_TOKEN` |
| PostgreSQL Runtime Bridge & Sync | `postgres_bridge` | **Live when configured** (`503` otherwise) | `DATABASE_URL` |
| Default Demo Discovery Pulses | `code_scan`, `saas_scan`, `api_telemetry` | **Simulated** (training/demo only) | None |

---

## 1. Local Code Scanner (`POST /connectors/code/scan-local`)

Scans project files and manifests (`package.json`, `requirements.txt`, `pyproject.toml`, `go.mod`, `.ts`, `.js`, `.py`, etc.) for 16 AI SDK signatures with line-level evidence.

- **Environment Variable:** `CODE_SCAN_ROOT` (defaults to the application workspace root).
- **Safety:** Strictly rejects relative path traversal (`..`) outside `CODE_SCAN_ROOT`.
- **Example Request:**
  ```json
  { "subdir": "src", "register": false }
  ```

---

## 2. GitHub Repository Scanner (`POST /connectors/github/scan`)

Fetches up to 15 manifest files via the GitHub REST API (`https://api.github.com/repos/...`) and identifies 15 AI SDK patterns with confidence scores and file-path evidence.

- **Required Env Vars:**
  ```env
  GITHUB_TOKEN=ghp_read_only_repo_token
  GITHUB_REPO=organization/repository
  GITHUB_BRANCH=main
  ```
- **Token Scope:** Fine-grained read-only `Contents: Read` permission on the target repository.
- **Unconfigured Behavior:** Returns HTTP `503` with `{ "configured": false }` rather than fabricating results.

---

## 3. SaaS Embedded-AI Catalog & Live Probes

### A. CSV / JSON Import (`POST /connectors/saas/import`)
Matches exported SSO app inventories (Okta, Entra ID, Google Workspace) or procurement vendor lists against 17 embedded-AI SaaS products (Salesforce, Slack, Notion, Zoom, Atlassian, Microsoft 365, etc.).

```json
{
  "format": "auto",
  "data": "name,owner\nSalesforce,Sales Ops\nNotion,",
  "register": false
}
```
Rows without an owner are automatically flagged as `is_shadow: true`.

### B. Slack & Notion Probes (`POST /connectors/saas/probe-live`)
```env
SLACK_BOT_TOKEN=xoxb-...
NOTION_TOKEN=secret_...
```
Calls live Slack/Notion auth-test endpoints to verify connectivity honestly without storing or echoing token values.

---

## 4. API Gateway Telemetry Analyzer (`POST /connectors/telemetry/scan`)

Parses Envoy, Kong, Nginx, JSONL, or plain-text outbound proxy logs to detect 15 AI provider endpoints (OpenAI, Anthropic, Google Gemini, Cohere, Mistral, Bedrock, Azure OpenAI, etc.), hit counts, and model identifiers.

```json
{
  "logs": "2026-12-29 POST https://api.openai.com/v1/chat/completions model=\"gpt-4o\" status=200",
  "register": false
}
```

---

## 5. PostgreSQL Sync (`GET /db/status`, `POST /db/postgres/verify`, `POST /db/postgres/sync`)

InventoryPulse AI persists durably in **SQLite WAL** (`./data/inventorypulse.db`, **5 migrations**, **13 tables**) out of the box. To mirror or migrate into managed PostgreSQL:

1. Attach a PostgreSQL database and set:
   ```env
   DATABASE_URL=postgres://user:password@host:5432/inventorypulse?sslmode=require
   ```
2. Verify connectivity and apply `db/migrations/postgres/001_schema.sql`:
   ```bash
   curl -X POST http://127.0.0.1:3000/db/postgres/verify
   ```
3. Run a transactional zero-loss upsert across all 13 tables (`ai_systems`, `discovery_pulses`, `vendors`, `incidents`, `governance_decisions`, `audit_log`, `governance_policies`, `scan_schedule`, `monitoring_alerts`, `system_change_history`, `export_history`, `compliance_assessments`, plus auth tables in Postgres DDL):
   ```bash
   curl -X POST http://127.0.0.1:3000/db/postgres/sync
   ```
4. **Never leak credentials:** `GET /db/status` exposes only host, database name, and SSL boolean — never the username, password, or full DSN. `src/logger.ts` automatically redacts DSN passwords from logs.

---

## 6. Local Docker Compose Deployment

```bash
# Default durable SQLite WAL mode
docker compose up --build

# Optional local PostgreSQL profile
docker compose --profile postgres up --build
```
