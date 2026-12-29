# Integrations & Runtime Setup Guide — InventoryPulse AI

**Brand:** Cloud Dynasty · *Beyond Boundaries. Beyond Time.*  
**Version:** `2.6.0`

This guide documents how each connector and database bridge works, which integrations operate **live** out of the box, which require **external credentials**, and which remain labeled **simulated demo adapters**.

---

## Status Matrix

| Capability | Identifier | Status | Env Variables Required |
| --- | --- | --- | --- |
| Live Multi-Source Discovery Pulse | `POST /pulse?mode=live` | **Live** (runs local code scan + any configured SaaS/API/GitHub sources) | Optional `CODE_SCAN_ROOT`, `SAAS_CATALOG_PATH`, `TELEMETRY_LOG_PATH`, `LIVE_SCHEDULER` |
| Local Workspace Code Scanner | `code_local_live` | **Live** (no creds needed) | Optional `CODE_SCAN_ROOT` |
| SaaS SSO / Procurement Importer | `saas_catalog_live` | **Live** (CSV/JSON upload or `SAAS_CATALOG_PATH`) | Optional `SAAS_CATALOG_PATH` |
| API Gateway Telemetry Analyzer | `telemetry_log_live` | **Live** (log paste/upload or `TELEMETRY_LOG_PATH`) | Optional `TELEMETRY_LOG_PATH` |
| GitHub Repository Manifest Scanner | `github_live` | **Live for public `owner/repo`** (`GITHUB_TOKEN` for private) | Optional `GITHUB_REPO`, `GITHUB_TOKEN`, `GITHUB_BRANCH` |
| Slack Workspace AI Discovery | `slack_live` | **Live when configured** | `SLACK_BOT_TOKEN` |
| Notion Workspace AI Discovery | `notion_live` | **Live when configured** | `NOTION_TOKEN` |
| Online SQLite Hot Backup & Postgres SQL Dump | `/db/sqlite/backup/download`, `/db/postgres/dump.sql` | **Live** (no external creds needed) | None |
| PostgreSQL Runtime Bridge & Sync | `postgres_bridge` | **Live when configured** (`503` otherwise) | `DATABASE_URL` |
| Default Demo Discovery Pulses | `code_scan`, `saas_scan`, `api_telemetry` (`?mode=demo`) | **Simulated** (training/demo only) | None |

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

Fetches up to 15 manifest files via the GitHub REST API (`https://api.github.com/repos/...`) and identifies 15 AI SDK patterns with confidence scores and file-path evidence. Public `owner/repo` repositories scan without a token and automatically detect `default_branch` when `branch` is omitted.

- **Optional Env Vars (required for private repositories / automated pulses):**
  ```env
  GITHUB_REPO=organization/repository
  GITHUB_TOKEN=ghp_read_only_repo_token
  GITHUB_BRANCH=main
  ```
- **Token Scope:** Fine-grained read-only `Contents: Read` permission on the target repository.
- **Missing Repo Behavior:** Returns HTTP `503` with `{ "configured": false }` when neither `repo` nor `GITHUB_REPO` is specified.

---

## 3. SaaS Embedded-AI Catalog & Live Probes

### A. CSV / JSON File Upload & Import (`POST /connectors/saas/import`)
Matches uploaded or pasted SSO app inventories (Okta, Entra ID, Google Workspace, Slack app exports, Notion CSVs) or procurement vendor lists against **25** embedded-AI SaaS products (Salesforce, Slack, Notion, Cursor, Perplexity, ServiceNow, Snowflake, Databricks, Zoom, Atlassian, Microsoft 365, etc.).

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

## 5. SQLite Hot Backups, SQL Dumps & PostgreSQL Sync (`GET /db/status`, `/db/sqlite/backup/download`, `/db/postgres/dump.sql`, `POST /db/postgres/verify`, `POST /db/postgres/sync`)

InventoryPulse AI persists durably in **SQLite WAL** (`./data/inventorypulse.db`, **6 migrations**, **15 domain tables** + auth tables) out of the box.

- **Online SQLite Backup (`GET /db/sqlite/backup/download`)**: Creates a consistent `VACUUM INTO` snapshot without stopping writes and returns `X-Export-SHA256`.
- **Portable PostgreSQL `.sql` Dump (`GET /db/postgres/dump.sql`)**: Exports `db/migrations/postgres/001_schema.sql` plus transactional `INSERT ... ON CONFLICT` statements across all **15** domain tables so you can import directly via `psql` before attaching a live connection string.

To connect a live managed PostgreSQL server:

1. Attach a PostgreSQL database and set:
   ```env
   DATABASE_URL=postgres://user:password@host:5432/inventorypulse?sslmode=require
   ```
2. Verify connectivity and apply `db/migrations/postgres/001_schema.sql`:
   ```bash
   curl -X POST http://127.0.0.1:3000/db/postgres/verify
   ```
3. Run a transactional zero-loss upsert across all 15 domain tables:
   ```bash
   curl -X POST http://127.0.0.1:3000/db/postgres/sync
   ```
4. **Never leak credentials:** `GET /db/status` and `GET /connectors/diagnostics` expose only host, database name, SSL boolean, and configured flags — never usernames, passwords, or tokens. `src/logger.ts` automatically redacts DSN passwords from logs.

---

## 6. Local Docker Compose Deployment

```bash
# Default durable SQLite WAL mode
docker compose up --build

# Optional local PostgreSQL profile
docker compose --profile postgres up --build
```
