# InventoryPulse AI — Future Roadmap

**Cloud Dynasty** · *Beyond Boundaries. Beyond Time.*

This roadmap documents deferred enterprise capabilities temporarily parked outside the active open-preview workspace so the team can explore and operate InventoryPulse AI without an upfront login wall.

---

## 1. Re-enable Authentication & RBAC ("Claim Workspace Admin") *(Temporarily Disabled)*

The complete authentication engine, salted `scrypt` password hashing, SHA-256 session storage, role-based access control (`admin`, `governor`, `auditor`, `viewer`), and first-run admin setup screen are **already implemented** in the codebase (`src/auth.ts`, `server.ts`, `public/index.html`, `public/app.js`) and gated behind `ENABLE_AUTH`.

### Temporarily Removed First-Run Setup Screen Copy
```text
InventoryPulse AI

Claim Workspace Admin

No administrator account exists yet. Create the first admin account to unlock InventoryPulse AI. Once claimed, this setup form locks permanently.

Display name: e.g. Alex Rivera
Work email *: admin@company.com
Password (min 8 characters) *: Choose a strong password

[ Create Admin & Enter ]

Cloud Dynasty · RBAC Protected | Toggle Theme
```

### Planned Scope When Re-Enabled
- **Roles Matrix**:
  - `admin`: Full control, user/role management, delete systems/vendors, migration status.
  - `governor`: Register/update/audit systems, bulk updates, discovery pulses, governance decisions, vendor & incident CRUD, JSON import/export.
  - `auditor`: Read inventory/analytics/compliance/audit log, download JSON/CSV exports, mark systems audited.
  - `viewer`: Read-only access across inventory, discovery status, compliance evaluations, vendors, and incidents.
- **Auth Hardening**:
  - First-run admin claim locks permanently (`409 Conflict`) once an admin account exists or `ADMIN_PASSCODE` is set.
  - `ADMIN_PASSCODE` environment variable overrides fallback local admin login.
  - Session tokens are stored only as SHA-256 digests in SQLite and kept in browser JS memory.
- **How to Re-Enable**:
  1. Set `ENABLE_AUTH=true` in the server environment (and optionally `ADMIN_PASSCODE`).
  2. Restart the server. The Claim Workspace Admin screen (or Sign In form) activates automatically, and every API route enforces `401`/`403` checks.

---

## 2. Hosted PostgreSQL Production Database

- Apply the prepared reference migration script at `db/migrations/postgres/001_schema.sql` against a dedicated hosted PostgreSQL instance (e.g., Cloud SQL, RDS, or self-hosted Postgres).
- Swap the `InventoryRepository` / `EnterpriseGovernanceStore` adapter from `node:sqlite` (`./data/inventorypulse.db`) to a pooled `pg` / Drizzle driver with automated CI/CD migration checks.
- Enable automated backups, point-in-time recovery, and read replicas for compliance reporting.

---

## 3. Enterprise SSO, Multi-Tenancy & Security Hardening

- OIDC / SAML 2.0 SSO (Okta, Microsoft Entra ID, Google Workspace) with SCIM role sync.
- Multi-tenant organization isolation with row-level security (`org_id` scoped queries).
- MFA enforcement for `admin` and `governor` roles.
- Configurable session timeouts, IP allowlists, and signed immutable audit log exports.

---

## 4. Live Discovery Connectors & Background Scheduling

- Live GitHub, GitLab, and Bitbucket repository scanners detecting AI SDKs, model endpoints, and agent frameworks.
- Cloud & gateway connectors (AWS Bedrock, Azure OpenAI, Google Vertex AI, Kubernetes, API gateways) using least-privilege read-only credentials.
- Scheduled background discovery jobs with retries, drift alerts, stale-inventory reminders, and notification routing (Slack, Teams, email, webhooks).

---

## 5. Advanced Reporting & Governance Automation

- Scheduled Excel and branded PDF executive/compliance evidence packages with provenance hashes.
- Customizable vendor risk questionnaires and evidence attachments.
- Configurable approval workflows, exception expiry reminders, and SLA escalation tracking.
