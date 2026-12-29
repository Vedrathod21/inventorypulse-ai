import express, { type NextFunction, type Request, type Response } from "express";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AuthError,
  AuthService,
  isUserRole,
  type AuthPrincipal,
  type UserRole,
} from "./src/auth.js";
import { InventoryDatabase } from "./src/db/database.js";
import { logEvent } from "./src/logger.js";
import type { CodeSignal, SaaSSignal, TelemetrySignal } from "./src/discovery.js";
import {
  buildComplianceEvaluations,
  EnterpriseGovernanceStore,
  runNaturalLanguageSearch,
  type AIIncident,
  type GovernanceDecision,
  type VendorProfile,
} from "./src/enterprise.js";
import {
  ConnectorNotConfiguredError,
  runLiveGitHubScan,
} from "./src/connectors/github.js";
import { analyzeTelemetryLogs } from "./src/connectors/apiTelemetry.js";
import { getConnectorDiagnostics, runLiveConnectorPulse } from "./src/connectors/livePulse.js";
import { runLiveLocalCodeScan } from "./src/connectors/localCode.js";
import { analyzeSaasCatalog, probeConfiguredSaasApis } from "./src/connectors/saasCatalog.js";
import {
  generatePostgresSqlDump,
  getPostgresStatus,
  PostgresNotConfiguredError,
  syncSqliteToPostgres,
  verifyPostgresConnection,
} from "./src/db/postgres.js";
import {
  answerGovernanceQuestion,
  buildRelationshipGraph,
  computeGovernanceMaturity,
} from "./src/intelligence.js";
import {
  createAISystem,
  isRiskLevel,
  isSystemStatus,
  RiskLevel,
  SystemStatus,
} from "./src/models.js";
import { openApiSpec } from "./src/openapi.js";
import {
  PolicyEngine,
  VALID_POLICY_RULES,
  type PolicyRuleType,
  type PolicySeverity,
} from "./src/policies.js";
import { InventoryRepository } from "./src/repository.js";
import { buildExcelAuditWorkbook, buildExecutiveReport } from "./src/reports.js";
import { evaluateSystemRisk } from "./src/riskEngine.js";
import { MonitoringScheduler } from "./src/scheduler.js";
import { InventoryPulseService, type SystemUpdatePatch } from "./src/service.js";

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthPrincipal;
      authToken?: string;
    }
  }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
function resolvePublicDir(): string {
  const candidates = [
    path.resolve(process.cwd(), "public"),
    path.resolve(__dirname, "public"),
    path.resolve(__dirname, "../public"),
  ];
  return candidates.find((dir) => fs.existsSync(dir)) ?? path.resolve(process.cwd(), "public");
}

const publicDir = resolvePublicDir();

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(express.json({ limit: "2mb" }));

// Baseline HTTP security headers
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

// Strict same-origin CORS (never emits wildcard '*' on authenticated endpoints)
app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.header("Origin");
  if (origin) {
    try {
      const originHost = new URL(origin).host;
      const reqHost = req.header("X-Forwarded-Host") || req.header("Host") || "";
      if (originHost && reqHost && originHost === reqHost) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
        res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
      }
    } catch {
      // Ignore malformed Origin
    }
  }
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
});

// Sliding-window rate limiters (stricter bucket for auth routes)
const writeBuckets = new Map<string, number[]>();
const authBuckets = new Map<string, number[]>();
const RATE_WINDOW_MS = 60_000;
const WRITE_RATE_LIMIT_MAX = 120;
const AUTH_RATE_LIMIT_MAX = 25;

function checkRateLimit(bucket: Map<string, number[]>, key: string, max: number): boolean {
  const now = Date.now();
  const hits = (bucket.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (hits.length >= max) {
    bucket.set(key, hits);
    return false;
  }
  hits.push(now);
  bucket.set(key, hits);
  return true;
}

app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") {
    next();
    return;
  }
  const key = req.ip || req.socket.remoteAddress || "unknown";
  if (req.path === "/auth/login" || req.path === "/auth/setup") {
    if (!checkRateLimit(authBuckets, key, AUTH_RATE_LIMIT_MAX)) {
      res.status(429).json({ detail: "Too many authentication attempts. Please retry shortly." });
      return;
    }
    next();
    return;
  }
  if (!checkRateLimit(writeBuckets, key, WRITE_RATE_LIMIT_MAX)) {
    res.status(429).json({ detail: "Too many write requests. Please retry shortly." });
    return;
  }
  next();
});

let db = new InventoryDatabase();
let service = new InventoryPulseService(new InventoryRepository(db));
let governance = new EnterpriseGovernanceStore(db);
let auth = new AuthService(db);
let policies = new PolicyEngine(db);
let scheduler = new MonitoringScheduler(db);

function syncLiveAlerts() {
  const systems = service.listSystems();
  const vendors = governance.listVendors();
  const incidents = governance.listIncidents();
  const violations = policies.evaluateViolations(systems, vendors);
  return scheduler.syncAlerts({ systems, vendors, incidents, violations });
}

async function executeScheduledScan(
  actor = "Background Scheduler",
  mode: "live" | "demo" = process.env.LIVE_SCHEDULER === "true" ? "live" : "demo",
) {
  const sched = scheduler.getSchedule();
  let report;
  let streams;
  if (mode === "live") {
    const liveRes = await runLiveConnectorPulse({
      service,
      governance,
      include_code: sched.include_code,
      include_saas: sched.include_saas,
      include_api: sched.include_api,
    });
    report = liveRes.report;
    streams = liveRes.streams;
  } else {
    report = service.runContinuousPulse({
      include_code: sched.include_code,
      include_saas: sched.include_saas,
      include_api: sched.include_api,
    });
    if (sched.include_code) governance.recordConnectorRun("code_scan");
    if (sched.include_saas) governance.recordConnectorRun("saas_scan");
    if (sched.include_api) governance.recordConnectorRun("api_telemetry");
  }
  const alerts = syncLiveAlerts();
  scheduler.recordRunResult("ok");
  governance.recordAudit({
    actor,
    action: "scheduled_pulse_completed",
    entity_type: "discovery",
    entity_id: report.pulse_id,
    entity_name: "Scheduled Pulse",
    summary: `Pulse (${mode}) finished: ${report.new_shadow_systems} new, ${report.updated_systems} merged, ${alerts.length} active alert(s).`,
  });
  return { mode, report, streams, alerts_count: alerts.length };
}

scheduler.attachRunner(() => {
  void executeScheduledScan("Background Scheduler").catch((err) => {
    logEvent("error", "scheduled_scan_failed", {
      error: err instanceof Error ? err.message : "unknown",
    });
  });
});

function parseBooleanParam(value: unknown, defaultValue: boolean): boolean {
  if (value === undefined || value === null || value === "") {
    return defaultValue;
  }
  const normalized = String(value).trim().toLowerCase();
  if (["true", "1", "yes"].includes(normalized)) return true;
  if (["false", "0", "no"].includes(normalized)) return false;
  return defaultValue;
}

function parseStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function extractBearerToken(req: Request): string {
  const header = req.header("Authorization") ?? "";
  if (!header.startsWith("Bearer ")) return "";
  return header.slice(7).trim();
}

function isAuthEnabled(): boolean {
  return process.env.ENABLE_AUTH === "true";
}

function getActor(req: Request): string {
  if (req.authUser) {
    return `${req.authUser.display_name} (${req.authUser.role})`;
  }
  return "Workspace User";
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!isAuthEnabled()) {
    req.authUser = {
      user_id: null,
      email: "workspace@local",
      display_name: "Workspace User",
      role: "admin",
      auth_source: "local_user",
      expires_at: "",
    };
    next();
    return;
  }
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ detail: "Authentication required. Sign in to access this resource." });
    return;
  }
  const principal = auth.verifyToken(token);
  if (!principal) {
    res.status(401).json({ detail: "Session expired or invalid. Please sign in again." });
    return;
  }
  req.authUser = principal;
  req.authToken = token;
  next();
}

function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!isAuthEnabled()) {
      next();
      return;
    }
    if (!req.authUser) {
      res.status(401).json({ detail: "Authentication required." });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({
        detail: `Access denied. Role '${req.authUser.role}' lacks permission for this action.`,
      });
      return;
    }
    next();
  };
}

function seedDemoData(svc: InventoryPulseService, gov: EnterpriseGovernanceStore): void {
  if (svc.repo.count() > 0) {
    return;
  }

  gov.seedDefaults();

  const supportAgent = svc.register(
    createAISystem({
      name: "Official Customer Support Agent",
      description: "Production Tier-1 support triage workflow integrated with Zendesk.",
      owner: "CX Platform",
      department: "Customer Experience",
      vendor: "Internal",
      version: "2.4.1",
      purpose: "Tier-1 support triage",
      risk_level: RiskLevel.LIMITED,
      status: SystemStatus.APPROVED,
      is_shadow: false,
      models_used: ["gpt-4o"],
      data_categories: ["support_tickets", "customer_communication"],
      endpoints: ["support-agent.internal.corp/v2/triage"],
      eu_ai_act_category: "limited",
      tags: ["approved", "production"],
      compliance_notes: "Transparency notice shown in chat header per Article 50.",
    }),
  );

  svc.runContinuousPulse();
  gov.recordConnectorRun("code_scan");
  gov.recordConnectorRun("saas_scan");
  gov.recordConnectorRun("api_telemetry");

  const shadows = svc.listSystems(true);
  if (shadows.length > 0) {
    const target = shadows[0];
    svc.updateRisk(target.id, RiskLevel.LIMITED, "limited");
    const updated = svc.get(target.id);
    if (updated) {
      updated.owner = "Security / AI Governance";
      updated.department = "Security";
      updated.is_shadow = false;
      updated.status = SystemStatus.UNDER_REVIEW;
      svc.repo.upsert(updated);
      svc.markAudited(updated.id);
    }
  }

  gov.recordDecision({
    system_id: supportAgent.id,
    system_name: supportAgent.name,
    decision: "approve",
    reviewer: "AI Governance Committee",
    rationale: "Transparency banner verified and data retention limited to 30 days.",
    review_due: null,
  });

  const proxy = svc.listSystems().find((s) => s.name === "Unknown OpenAI Proxy");
  if (proxy) {
    gov.createIncident({
      title: "Unapproved outbound OpenAI proxy detected",
      category: "shadow_api",
      severity: "high",
      description:
        "API telemetry flagged direct calls to api.openai.com/v1/chat/completions outside the enterprise AI gateway.",
      affected_system_ids: [proxy.id],
      affected_system_names: [proxy.name],
      reporter: "Security Operations",
      remediation_plan: "Identify owning team, migrate traffic behind approved gateway, and confirm DPA scope.",
    });
  }

  gov.recordAudit({
    actor: "System Bootstrap",
    action: "demo_seed_completed",
    entity_type: "discovery",
    entity_id: null,
    entity_name: "Initial Demo Register",
    summary: `Seeded ${svc.repo.count()} AI systems, ${gov.vendorCount()} vendor profiles, and 1 sample incident into SQLite storage.`,
  });
}

if (process.env.SEED_DEMO !== "false") {
  seedDemoData(service, governance);
}

// ---------- Public Health & Auth Endpoints ----------

app.get("/health", (_req: Request, res: Response) => {
  const authEnabled = isAuthEnabled();
  res.json({
    status: "ok",
    product: "InventoryPulse AI",
    brand: "Cloud Dynasty",
    tagline: "Beyond Boundaries. Beyond Time.",
    persistence: db.location === ":memory:" ? "sqlite_memory" : "sqlite_wal_persistent",
    migrations_applied: db.listMigrations().length,
    systems_count: service.repo.count(),
    auth_enabled: authEnabled,
    auth_mode: authEnabled ? auth.getStatus().auth_mode : "disabled_open_preview",
  });
});

app.get("/auth/status", (req: Request, res: Response) => {
  if (!isAuthEnabled()) {
    res.json({
      auth_enabled: false,
      requires_setup: false,
      env_admin_configured: false,
      auth_mode: "disabled_open_preview",
      authenticated: true,
      user: {
        user_id: null,
        email: "workspace@local",
        display_name: "Workspace User",
        role: "admin",
        auth_source: "local_user",
        expires_at: "",
      },
    });
    return;
  }
  const status = auth.getStatus();
  const token = extractBearerToken(req);
  const user = token ? auth.verifyToken(token) : null;
  res.json({
    auth_enabled: true,
    ...status,
    authenticated: Boolean(user),
    user,
  });
});

app.post("/auth/setup", (req: Request, res: Response) => {
  try {
    const body = req.body as Record<string, unknown> | undefined;
    const email = typeof body?.email === "string" ? body.email : "";
    const displayName = typeof body?.display_name === "string" ? body.display_name : "";
    const password = typeof body?.password === "string" ? body.password : "";

    const result = auth.setupInitialAdmin({
      email,
      display_name: displayName,
      password,
    });

    governance.recordAudit({
      actor: `${result.user.display_name} (admin)`,
      action: "workspace_admin_claimed",
      entity_type: "governance",
      entity_id: result.user.user_id,
      entity_name: result.user.email,
      summary: "Initial workspace administrator account claimed via first-run setup.",
    });

    res.status(201).json(result);
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.status).json({ detail: err.message });
      return;
    }
    throw err;
  }
});

app.post("/auth/login", (req: Request, res: Response) => {
  try {
    const body = req.body as Record<string, unknown> | undefined;
    const email = typeof body?.email === "string" ? body.email : undefined;
    const password = typeof body?.password === "string" ? body.password : "";
    const result = auth.login({ email, password });

    governance.recordAudit({
      actor: `${result.user.display_name} (${result.user.role})`,
      action: "auth_login",
      entity_type: "governance",
      entity_id: result.user.user_id,
      entity_name: result.user.email,
      summary: `Signed in via ${result.user.auth_source}.`,
    });

    res.json(result);
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.status).json({ detail: err.message });
      return;
    }
    throw err;
  }
});

app.post("/auth/logout", requireAuth, (req: Request, res: Response) => {
  if (req.authToken) {
    auth.revokeToken(req.authToken);
  }
  governance.recordAudit({
    actor: getActor(req),
    action: "auth_logout",
    entity_type: "governance",
    entity_id: req.authUser?.user_id ?? null,
    entity_name: req.authUser?.email ?? null,
    summary: "Signed out and revoked session token.",
  });
  res.json({ logged_out: true });
});

app.get("/auth/me", requireAuth, (req: Request, res: Response) => {
  res.json({ user: req.authUser });
});

// ---------- Admin User Management & Migration Status ----------

app.get("/auth/users", requireAuth, requireRole("admin"), (_req: Request, res: Response) => {
  res.json(auth.listUsers());
});

app.post("/auth/users", requireAuth, requireRole("admin"), (req: Request, res: Response) => {
  try {
    const body = req.body as Record<string, unknown> | undefined;
    const email = typeof body?.email === "string" ? body.email : "";
    const displayName = typeof body?.display_name === "string" ? body.display_name : "";
    const role = body?.role;
    const password = typeof body?.password === "string" ? body.password : "";

    if (!isUserRole(role)) {
      res.status(422).json({ detail: "Invalid role. Expected admin, governor, auditor, or viewer." });
      return;
    }

    const created = auth.createUser({ email, display_name: displayName, role, password });
    governance.recordAudit({
      actor: getActor(req),
      action: "user_created",
      entity_type: "governance",
      entity_id: created.id,
      entity_name: created.email,
      summary: `Created user '${created.display_name}' with role '${created.role}'.`,
    });
    res.status(201).json(created);
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.status).json({ detail: err.message });
      return;
    }
    throw err;
  }
});

app.patch("/auth/users/:id/role", requireAuth, requireRole("admin"), (req: Request, res: Response) => {
  try {
    const body = req.body as Record<string, unknown> | undefined;
    const role = body?.role;
    if (!isUserRole(role)) {
      res.status(422).json({ detail: "Invalid role. Expected admin, governor, auditor, or viewer." });
      return;
    }
    const updated = auth.updateUserRole(req.params.id, role, req.authUser?.user_id ?? null);
    governance.recordAudit({
      actor: getActor(req),
      action: "user_role_updated",
      entity_type: "governance",
      entity_id: updated.id,
      entity_name: updated.email,
      summary: `Updated role to '${updated.role}'.`,
    });
    res.json(updated);
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.status).json({ detail: err.message });
      return;
    }
    throw err;
  }
});

app.delete("/auth/users/:id", requireAuth, requireRole("admin"), (req: Request, res: Response) => {
  try {
    const deleted = auth.deleteUser(req.params.id, req.authUser?.user_id ?? null);
    if (!deleted) {
      res.status(404).json({ detail: "User not found." });
      return;
    }
    governance.recordAudit({
      actor: getActor(req),
      action: "user_deleted",
      entity_type: "governance",
      entity_id: req.params.id,
      entity_name: req.params.id,
      summary: "Removed user account and revoked active sessions.",
    });
    res.json({ deleted: true });
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.status).json({ detail: err.message });
      return;
    }
    throw err;
  }
});

app.get("/db/migrations", requireAuth, requireRole("admin"), (_req: Request, res: Response) => {
  res.json({
    engine: db.location === ":memory:" ? "sqlite_memory" : "sqlite_wal",
    postgres_reference_script: "db/migrations/postgres/001_schema.sql",
    applied: db.listMigrations(),
  });
});

// ---------- Protected AI Inventory & Governance APIs ----------

app.get("/db/status", requireAuth, (_req: Request, res: Response) => {
  res.json({
    ...getPostgresStatus(),
    sqlite_migrations_applied: db.listMigrations().length,
  });
});

app.post("/db/postgres/verify", requireAuth, requireRole("admin", "governor"), async (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  try {
    const result = await verifyPostgresConnection({ applySchema: body?.apply_schema === true });
    governance.recordAudit({
      actor: getActor(req),
      action: "postgres_verified",
      entity_type: "system",
      entity_id: null,
      entity_name: result.database,
      summary: `Verified PostgreSQL connectivity (${result.migrations_applied} migrations present).`,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof PostgresNotConfiguredError) {
      res.status(err.status).json({ detail: err.message, configured: false });
      return;
    }
    const msg = err instanceof Error ? err.message : "PostgreSQL connection check failed.";
    res.status(502).json({ detail: msg });
  }
});

app.post("/db/postgres/sync", requireAuth, requireRole("admin"), async (req: Request, res: Response) => {
  try {
    const result = await syncSqliteToPostgres(db);
    governance.recordAudit({
      actor: getActor(req),
      action: "postgres_synced",
      entity_type: "system",
      entity_id: null,
      entity_name: result.database,
      summary: `Synced ${result.total_rows} row(s) across ${Object.keys(result.table_counts).length} table(s) from SQLite to PostgreSQL.`,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof PostgresNotConfiguredError) {
      res.status(err.status).json({ detail: err.message, configured: false });
      return;
    }
    const msg = err instanceof Error ? err.message : "PostgreSQL sync failed.";
    res.status(502).json({ detail: msg });
  }
});

app.get("/db/sqlite/backup/download", requireAuth, requireRole("admin", "governor", "auditor"), (req: Request, res: Response) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ip-sqlite-backup-"));
  const backupFile = path.join(tmpDir, "inventorypulse-backup.db");
  try {
    db.createBackupSnapshot(backupFile);
    const buffer = fs.readFileSync(backupFile);
    const checksum = createHash("sha256").update(buffer).digest("hex");
    governance.recordExport({
      format: "sqlite_backup",
      report_version: "2.6.0",
      actor: getActor(req),
      record_count: service.listSystems().length,
      filter_summary: "vacuum_into_snapshot",
      checksum_sha256: checksum,
    });
    res.setHeader("X-Export-SHA256", checksum);
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", 'attachment; filename="inventorypulse-backup.db"');
    res.send(buffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "SQLite backup snapshot failed.";
    logEvent("error", "sqlite_backup_failed", { error: msg });
    res.status(500).json({ detail: "Failed to generate SQLite backup snapshot." });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

app.get("/db/postgres/dump.sql", requireAuth, requireRole("admin", "governor", "auditor"), (req: Request, res: Response) => {
  try {
    const sqlDump = generatePostgresSqlDump(db);
    const checksum = createHash("sha256").update(sqlDump).digest("hex");
    governance.recordExport({
      format: "postgres_sql",
      report_version: "2.6.0",
      actor: getActor(req),
      record_count: service.listSystems().length,
      filter_summary: "full_15_table_sql_dump",
      checksum_sha256: checksum,
    });
    res.setHeader("X-Export-SHA256", checksum);
    res.setHeader("Content-Type", "application/sql; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="inventorypulse-postgres-dump.sql"');
    res.send(sqlDump);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "PostgreSQL SQL dump failed.";
    logEvent("error", "postgres_sql_dump_failed", { error: msg });
    res.status(500).json({ detail: "Failed to generate PostgreSQL SQL dump." });
  }
});

app.post("/systems", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body.name !== "string" || !body.name.trim()) {
    res.status(422).json({ detail: "Field 'name' is required and cannot be empty" });
    return;
  }

  const rawRisk = body.risk_level ?? RiskLevel.UNKNOWN;
  if (!isRiskLevel(rawRisk)) {
    res.status(422).json({
      detail: `Invalid risk_level. Expected one of: ${Object.values(RiskLevel).join(", ")}`,
    });
    return;
  }

  const isShadow = Boolean(body.is_shadow ?? false);
  const rawStatus = body.status;
  let status = isShadow ? SystemStatus.SHADOW : SystemStatus.REGISTERED;
  if (rawStatus !== undefined && rawStatus !== "") {
    if (!isSystemStatus(rawStatus)) {
      res.status(422).json({
        detail: `Invalid status. Expected one of: ${Object.values(SystemStatus).join(", ")}`,
      });
      return;
    }
    status = rawStatus;
  }

  const system = createAISystem({
    name: body.name,
    description: typeof body.description === "string" && body.description.trim() ? body.description.trim() : null,
    owner: typeof body.owner === "string" && body.owner.trim() ? body.owner.trim() : null,
    department: typeof body.department === "string" && body.department.trim() ? body.department.trim() : null,
    vendor: typeof body.vendor === "string" && body.vendor.trim() ? body.vendor.trim() : null,
    version: typeof body.version === "string" && body.version.trim() ? body.version.trim() : null,
    purpose: typeof body.purpose === "string" && body.purpose.trim() ? body.purpose.trim() : null,
    risk_level: rawRisk,
    eu_ai_act_category:
      typeof body.eu_ai_act_category === "string" && body.eu_ai_act_category.trim()
        ? body.eu_ai_act_category.trim()
        : rawRisk === RiskLevel.UNKNOWN
          ? null
          : rawRisk,
    is_shadow: isShadow,
    is_embedded: Boolean(body.is_embedded ?? false),
    data_categories: parseStringArray(body.data_categories),
    endpoints: parseStringArray(body.endpoints),
    models_used: parseStringArray(body.models_used),
    tags: parseStringArray(body.tags),
    compliance_notes:
      typeof body.compliance_notes === "string" && body.compliance_notes.trim()
        ? body.compliance_notes.trim()
        : null,
    status,
  });

  const saved = service.register(system);
  governance.recordAudit({
    actor: getActor(req),
    action: "system_registered",
    entity_type: "system",
    entity_id: saved.id,
    entity_name: saved.name,
    summary: `Registered AI system (risk=${saved.risk_level}, status=${saved.status}, shadow=${saved.is_shadow}).`,
  });
  res.json(saved);
});

function querySystems(query: Request["query"]): {
  error?: string;
  items: ReturnType<InventoryPulseService["listSystems"]>;
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
} {
  const shadowOnly = parseBooleanParam(query.shadow_only, false);
  const statusParam = query.status;
  let statusFilter: SystemStatus | undefined;
  if (statusParam !== undefined && statusParam !== "") {
    if (!isSystemStatus(statusParam)) {
      return {
        error: `Invalid status. Expected one of: ${Object.values(SystemStatus).join(", ")}`,
        items: [],
        total: 0,
        limit: 100,
        offset: 0,
        has_more: false,
      };
    }
    statusFilter = statusParam;
  }

  let rows = service.listSystems(shadowOnly, statusFilter);
  const riskParam = typeof query.risk_level === "string" ? query.risk_level.trim() : "";
  if (riskParam) {
    if (!isRiskLevel(riskParam)) {
      return {
        error: `Invalid risk_level. Expected one of: ${Object.values(RiskLevel).join(", ")}`,
        items: [],
        total: 0,
        limit: 100,
        offset: 0,
        has_more: false,
      };
    }
    rows = rows.filter((s) => s.risk_level === riskParam);
  }
  const dept = typeof query.department === "string" ? query.department.trim().toLowerCase() : "";
  if (dept) rows = rows.filter((s) => (s.department ?? "").toLowerCase().includes(dept));
  const vendor = typeof query.vendor === "string" ? query.vendor.trim().toLowerCase() : "";
  if (vendor) rows = rows.filter((s) => (s.vendor ?? "").toLowerCase().includes(vendor));
  const source = typeof query.source === "string" ? query.source.trim().toLowerCase() : "";
  if (source) rows = rows.filter((s) => s.discovery_source.toLowerCase() === source);
  const search = typeof query.search === "string" ? query.search.trim().toLowerCase() : "";
  if (search) {
    rows = rows.filter((s) =>
      [s.name, s.owner ?? "", s.department ?? "", s.vendor ?? "", s.purpose ?? "", ...(s.models_used ?? [])]
        .join(" ")
        .toLowerCase()
        .includes(search),
    );
  }

  const sortBy = typeof query.sort_by === "string" ? query.sort_by.trim() : "name";
  const sortDir = String(query.sort_dir ?? "asc").toLowerCase() === "desc" ? -1 : 1;
  rows = [...rows].sort((a, b) => {
    if (sortBy === "risk_score") {
      return (evaluateSystemRisk(a).score - evaluateSystemRisk(b).score) * sortDir;
    }
    if (sortBy === "risk_level") {
      const order: Record<string, number> = { unknown: 0, minimal: 1, limited: 2, high: 3, unacceptable: 4 };
      return ((order[a.risk_level] ?? 0) - (order[b.risk_level] ?? 0)) * sortDir;
    }
    if (sortBy === "last_seen") {
      return String(a.last_seen ?? "").localeCompare(String(b.last_seen ?? "")) * sortDir;
    }
    return a.name.localeCompare(b.name) * sortDir;
  });

  const total = rows.length;
  const hasLimit = query.limit !== undefined && query.limit !== "";
  const limitRaw = hasLimit ? Number.parseInt(String(query.limit), 10) : Math.max(total, 1);
  const limit = Number.isFinite(limitRaw) ? Math.min(500, Math.max(1, limitRaw)) : 100;
  const offsetRaw = Number.parseInt(String(query.offset ?? "0"), 10);
  const offset = Number.isFinite(offsetRaw) ? Math.max(0, offsetRaw) : 0;
  const items = hasLimit || offset > 0 ? rows.slice(offset, offset + limit) : rows;
  return { items, total, limit, offset, has_more: offset + items.length < total };
}

app.get("/systems/query", requireAuth, (req: Request, res: Response) => {
  const result = querySystems(req.query);
  if (result.error) {
    res.status(422).json({ detail: result.error });
    return;
  }
  res.json({
    items: result.items,
    total: result.total,
    limit: result.limit,
    offset: result.offset,
    has_more: result.has_more,
  });
});

app.get("/systems", requireAuth, (req: Request, res: Response) => {
  const result = querySystems(req.query);
  if (result.error) {
    res.status(422).json({ detail: result.error });
    return;
  }
  res.setHeader("X-Total-Count", String(result.total));
  res.json(result.items);
});

app.post("/systems/bulk", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const ids = parseStringArray(body?.ids);
  const action = body?.action;
  if (!ids.length) {
    res.status(422).json({ detail: "Field 'ids' must be a non-empty array of system IDs" });
    return;
  }
  if (
    action !== "mark_audited" &&
    action !== "assign_owner" &&
    action !== "set_risk" &&
    action !== "set_status"
  ) {
    res.status(422).json({
      detail: "Invalid action. Expected mark_audited, assign_owner, set_risk, or set_status",
    });
    return;
  }
  if (action === "set_risk" && !isRiskLevel(body?.risk_level)) {
    res.status(422).json({ detail: "Valid 'risk_level' is required for set_risk action" });
    return;
  }
  if (action === "set_status" && !isSystemStatus(body?.status)) {
    res.status(422).json({ detail: "Valid 'status' is required for set_status action" });
    return;
  }

  const result = service.bulkUpdate({
    ids,
    action,
    owner: typeof body?.owner === "string" ? body.owner : undefined,
    risk_level: isRiskLevel(body?.risk_level) ? body.risk_level : undefined,
    eu_ai_act_category:
      typeof body?.eu_ai_act_category === "string" ? body.eu_ai_act_category : undefined,
    status: isSystemStatus(body?.status) ? body.status : undefined,
  });

  governance.recordAudit({
    actor: getActor(req),
    action: `bulk_${action}`,
    entity_type: "system",
    entity_id: null,
    entity_name: `${result.updated} systems`,
    summary: `Applied bulk action '${action}' across ${result.updated} AI system(s).`,
  });

  res.json(result);
});

app.get("/systems/:system_id", requireAuth, (req: Request, res: Response) => {
  const system = service.get(req.params.system_id);
  if (!system) {
    res.status(404).json({ detail: "System not found" });
    return;
  }
  res.json(system);
});

app.get("/systems/:system_id/risk-assessment", requireAuth, (req: Request, res: Response) => {
  const system = service.get(req.params.system_id);
  if (!system) {
    res.status(404).json({ detail: "System not found" });
    return;
  }
  res.json(evaluateSystemRisk(system));
});

app.patch("/systems/:system_id", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body !== "object") {
    res.status(422).json({ detail: "Request body must be a JSON object" });
    return;
  }

  const patch: SystemUpdatePatch = {};
  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim()) {
      res.status(422).json({ detail: "Field 'name' cannot be empty" });
      return;
    }
    patch.name = body.name;
  }
  if (body.description !== undefined) {
    patch.description = typeof body.description === "string" && body.description.trim() ? body.description.trim() : null;
  }
  if (body.owner !== undefined) patch.owner = typeof body.owner === "string" ? body.owner : null;
  if (body.department !== undefined) patch.department = typeof body.department === "string" ? body.department : null;
  if (body.vendor !== undefined) patch.vendor = typeof body.vendor === "string" ? body.vendor : null;
  if (body.version !== undefined) patch.version = typeof body.version === "string" ? body.version : null;
  if (body.eu_ai_act_category !== undefined) {
    patch.eu_ai_act_category =
      typeof body.eu_ai_act_category === "string" ? body.eu_ai_act_category : null;
  }
  if (body.compliance_notes !== undefined) {
    patch.compliance_notes = typeof body.compliance_notes === "string" ? body.compliance_notes : null;
  }
  if (body.risk_level !== undefined) {
    if (!isRiskLevel(body.risk_level)) {
      res.status(422).json({
        detail: `Invalid risk_level. Expected one of: ${Object.values(RiskLevel).join(", ")}`,
      });
      return;
    }
    patch.risk_level = body.risk_level;
  }
  if (body.status !== undefined) {
    if (!isSystemStatus(body.status)) {
      res.status(422).json({
        detail: `Invalid status. Expected one of: ${Object.values(SystemStatus).join(", ")}`,
      });
      return;
    }
    patch.status = body.status;
  }
  if (body.is_shadow !== undefined) patch.is_shadow = Boolean(body.is_shadow);
  if (body.is_embedded !== undefined) patch.is_embedded = Boolean(body.is_embedded);
  if (body.data_categories !== undefined) patch.data_categories = parseStringArray(body.data_categories);
  if (body.endpoints !== undefined) patch.endpoints = parseStringArray(body.endpoints);
  if (body.models_used !== undefined) patch.models_used = parseStringArray(body.models_used);
  if (body.tags !== undefined) patch.tags = parseStringArray(body.tags);

  const updated = service.updateSystem(req.params.system_id, patch);
  if (!updated) {
    res.status(404).json({ detail: "System not found" });
    return;
  }
  const actor = getActor(req);
  const changedFields = Object.keys(patch);
  governance.recordAudit({
    actor,
    action: "system_updated",
    entity_type: "system",
    entity_id: updated.id,
    entity_name: updated.name,
    summary: `Updated fields: ${changedFields.join(", ") || "none"}.`,
  });
  governance.recordSystemChange({
    system_id: updated.id,
    system_name: updated.name,
    change_type: "metadata_updated",
    actor,
    summary: `Updated fields: ${changedFields.join(", ") || "none"}.`,
    changes: patch as Record<string, unknown>,
  });
  res.json(updated);
});

app.delete("/systems/:system_id", requireAuth, requireRole("admin"), (req: Request, res: Response) => {
  const existing = service.get(req.params.system_id);
  const deleted = service.deleteSystem(req.params.system_id);
  if (!deleted) {
    res.status(404).json({ detail: "System not found" });
    return;
  }
  governance.recordAudit({
    actor: getActor(req),
    action: "system_deleted",
    entity_type: "system",
    entity_id: req.params.system_id,
    entity_name: existing?.name ?? req.params.system_id,
    summary: "Removed system record from the AI register.",
  });
  res.json({ deleted: true, id: req.params.system_id });
});

app.post("/systems/:system_id/audit", requireAuth, requireRole("admin", "governor", "auditor"), (req: Request, res: Response) => {
  const system = service.markAudited(req.params.system_id);
  if (!system) {
    res.status(404).json({ detail: "System not found" });
    return;
  }
  const actor = getActor(req);
  governance.recordAudit({
    actor,
    action: "system_audited",
    entity_type: "system",
    entity_id: system.id,
    entity_name: system.name,
    summary: `Marked audited; status=${system.status}, shadow=${system.is_shadow}.`,
  });
  governance.recordSystemChange({
    system_id: system.id,
    system_name: system.name,
    change_type: "audited",
    actor,
    summary: `Marked audited; status=${system.status}, shadow=${system.is_shadow}.`,
    changes: { status: system.status, is_shadow: system.is_shadow, last_audited: system.last_audited },
  });
  res.json(system);
});

app.patch("/systems/:system_id/risk", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const rawRisk = req.query.risk ?? (req.body as Record<string, unknown> | undefined)?.risk;
  if (!isRiskLevel(rawRisk)) {
    res.status(422).json({
      detail: `Query param 'risk' is required. Expected one of: ${Object.values(RiskLevel).join(", ")}`,
    });
    return;
  }

  const rawCategory =
    req.query.category ?? (req.body as Record<string, unknown> | undefined)?.category;
  const category = typeof rawCategory === "string" && rawCategory.trim() ? rawCategory.trim() : null;

  const system = service.updateRisk(req.params.system_id, rawRisk, category);
  if (!system) {
    res.status(404).json({ detail: "System not found" });
    return;
  }
  const actor = getActor(req);
  governance.recordAudit({
    actor,
    action: "risk_updated",
    entity_type: "system",
    entity_id: system.id,
    entity_name: system.name,
    summary: `Human-assigned risk level set to '${rawRisk}'.`,
  });
  governance.recordSystemChange({
    system_id: system.id,
    system_name: system.name,
    change_type: "risk_updated",
    actor,
    summary: `Risk level set to '${rawRisk}'${category ? ` (${category})` : ""}.`,
    changes: { risk_level: rawRisk, eu_ai_act_category: category ?? system.eu_ai_act_category },
  });
  res.json(system);
});

app.get("/systems/:system_id/history", requireAuth, (req: Request, res: Response) => {
  const system = service.get(req.params.system_id);
  if (!system) {
    res.status(404).json({ detail: "System not found" });
    return;
  }
  const limitParam = Number.parseInt(String(req.query.limit ?? "50"), 10);
  const limit = Number.isFinite(limitParam) ? Math.min(200, Math.max(1, limitParam)) : 50;
  res.json(governance.listSystemHistory(system.id, limit));
});

app.post("/pulse", requireAuth, requireRole("admin", "governor"), async (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const incCode = parseBooleanParam(req.query.include_code ?? body?.include_code, true);
  const incSaas = parseBooleanParam(req.query.include_saas ?? body?.include_saas, true);
  const incApi = parseBooleanParam(req.query.include_api ?? body?.include_api, true);
  const rawMode = String(req.query.mode ?? body?.mode ?? "demo").trim().toLowerCase();
  const mode = rawMode === "live" ? "live" : "demo";

  if (mode === "live") {
    const liveRes = await runLiveConnectorPulse({
      service,
      governance,
      include_code: incCode,
      include_saas: incSaas,
      include_api: incApi,
    });
    governance.recordAudit({
      actor: getActor(req),
      action: "live_pulse_executed",
      entity_type: "discovery",
      entity_id: liveRes.report.pulse_id,
      entity_name: "Live Discovery Pulse",
      summary: `Live pulse [${liveRes.streams.map((s) => `${s.stream}:${s.status}`).join(", ")}]: ${liveRes.report.new_shadow_systems} new, ${liveRes.report.updated_systems} merged.`,
    });
    res.json({
      ...liveRes.report,
      mode: "live",
      streams: liveRes.streams,
    });
    return;
  }

  const report = service.runContinuousPulse({
    include_code: incCode,
    include_saas: incSaas,
    include_api: incApi,
  });
  if (incCode) governance.recordConnectorRun("code_scan");
  if (incSaas) governance.recordConnectorRun("saas_scan");
  if (incApi) governance.recordConnectorRun("api_telemetry");
  governance.recordAudit({
    actor: getActor(req),
    action: "pulse_executed",
    entity_type: "discovery",
    entity_id: report.pulse_id,
    entity_name: "Discovery Pulse",
    summary: `Scanned [${[incCode && "code", incSaas && "saas", incApi && "api"].filter(Boolean).join(", ")}]: ${report.new_shadow_systems} new, ${report.updated_systems} merged (simulated adapters).`,
  });
  res.json(report);
});

app.get("/pulses", requireAuth, (_req: Request, res: Response) => {
  res.json(service.listPulses());
});

app.post("/discovery/ingest", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const source = body?.source;
  const signals = body?.signals;
  if (source !== "code_scan" && source !== "saas_scan" && source !== "api_telemetry") {
    res.status(422).json({
      detail: "Field 'source' must be one of: code_scan, saas_scan, api_telemetry",
    });
    return;
  }
  if (!Array.isArray(signals) || signals.length === 0) {
    res.status(422).json({ detail: "Field 'signals' must be a non-empty JSON array" });
    return;
  }
  const validSignals = signals.filter(
    (s): s is CodeSignal | SaaSSignal | TelemetrySignal =>
      Boolean(s && typeof s === "object" && typeof (s as { name?: unknown }).name === "string" && (s as { name: string }).name.trim()),
  );
  if (validSignals.length === 0) {
    res.status(422).json({ detail: "Each signal object must include a non-empty 'name' field" });
    return;
  }
  const report = service.ingestCustomSignals(source, validSignals);
  governance.recordConnectorRun(source);
  governance.recordAudit({
    actor: getActor(req),
    action: "signals_ingested",
    entity_type: "discovery",
    entity_id: report.pulse_id,
    entity_name: source,
    summary: `Ingested ${validSignals.length} custom signal(s): ${report.new_shadow_systems} new, ${report.updated_systems} merged.`,
  });
  res.json(report);
});

app.get("/connectors", requireAuth, (_req: Request, res: Response) => {
  res.json(governance.getConnectors());
});

app.get("/connectors/diagnostics", requireAuth, (_req: Request, res: Response) => {
  res.json(getConnectorDiagnostics());
});

app.post("/connectors/github/scan", requireAuth, requireRole("admin", "governor"), async (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  try {
    const result = await runLiveGitHubScan({
      repo: typeof body?.repo === "string" && body.repo.trim() ? body.repo.trim() : undefined,
      branch: typeof body?.branch === "string" && body.branch.trim() ? body.branch.trim() : undefined,
    });
    let newCount = 0;
    let mergedCount = 0;
    for (const sys of result.systems_found) {
      const before = service.repo.findByName(sys.name);
      service.register(sys);
      if (before) mergedCount += 1;
      else newCount += 1;
    }
    governance.recordConnectorRun("github_live");
    governance.recordAudit({
      actor: getActor(req),
      action: "github_live_scan",
      entity_type: "discovery",
      entity_id: null,
      entity_name: result.repository,
      summary: `Live scan inspected ${result.files_inspected} manifest(s): ${result.findings.length} finding(s), ${newCount} new, ${mergedCount} merged.`,
    });
    res.json({
      ...result,
      new_systems: newCount,
      updated_systems: mergedCount,
    });
  } catch (err) {
    if (err instanceof ConnectorNotConfiguredError) {
      res.status(err.status).json({ detail: err.message, configured: false });
      return;
    }
    const msg = err instanceof Error ? err.message : "GitHub scan failed";
    res.status(502).json({ detail: msg });
  }
});

// Live Local Workspace Code Scanner
app.post("/connectors/code/scan-local", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const subPath = typeof body?.sub_path === "string" ? body.sub_path : undefined;
  try {
    const result = runLiveLocalCodeScan({ subPath });
    let newCount = 0;
    let mergedCount = 0;
    for (const sys of result.systems_found) {
      const before = service.repo.findByName(sys.name);
      service.register(sys);
      if (before) mergedCount += 1;
      else newCount += 1;
    }
    governance.recordConnectorRun("code_local_live");
    governance.recordAudit({
      actor: getActor(req),
      action: "local_code_scan",
      entity_type: "discovery",
      entity_id: null,
      entity_name: result.scan_root,
      summary: `Live local scan inspected ${result.files_inspected} file(s): ${result.findings.length} match(es), ${newCount} new, ${mergedCount} merged.`,
    });
    res.json({ ...result, new_systems: newCount, updated_systems: mergedCount });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Local code scan failed";
    res.status(400).json({ detail: msg });
  }
});

// Live SaaS SSO / Procurement Catalog Analyzer
app.post("/connectors/saas/import", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const raw = typeof body?.data === "string" ? body.data : "";
  const format = body?.format === "json" || body?.format === "csv" ? body.format : "auto";
  if (!raw.trim()) {
    res.status(422).json({ detail: "Provide CSV, JSON, or newline-delimited vendor data in 'data'." });
    return;
  }
  try {
    const result = analyzeSaasCatalog(raw, format);
    let newCount = 0;
    let mergedCount = 0;
    for (const sys of result.systems_found) {
      const before = service.repo.findByName(sys.name);
      service.register(sys);
      if (before) mergedCount += 1;
      else newCount += 1;
    }
    governance.recordConnectorRun("saas_catalog_live");
    governance.recordAudit({
      actor: getActor(req),
      action: "saas_catalog_import",
      entity_type: "discovery",
      entity_id: null,
      entity_name: "SaaS Vendor Catalog",
      summary: `Analyzed ${result.rows_inspected} row(s): ${result.matches.length} embedded-AI match(es), ${newCount} new, ${mergedCount} merged.`,
    });
    res.json({ ...result, new_systems: newCount, updated_systems: mergedCount });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Invalid SaaS catalog payload";
    res.status(422).json({ detail: msg });
  }
});

// Optional live Slack / Notion credential probe
app.post("/connectors/saas/probe-live", requireAuth, requireRole("admin", "governor"), async (_req: Request, res: Response) => {
  const statuses = await probeConfiguredSaasApis();
  res.json({ providers: statuses });
});

// Live API Gateway / Proxy Telemetry Log Analyzer
app.post("/connectors/telemetry/scan", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const rawLogs = typeof body?.logs === "string" ? body.logs : "";
  if (!rawLogs.trim()) {
    res.status(422).json({ detail: "Provide API gateway/proxy logs or outbound hostnames in 'logs'." });
    return;
  }
  const result = analyzeTelemetryLogs(rawLogs);
  let newCount = 0;
  let mergedCount = 0;
  for (const sys of result.systems_found) {
    const before = service.repo.findByName(sys.name);
    service.register(sys);
    if (before) mergedCount += 1;
    else newCount += 1;
  }
  governance.recordConnectorRun("telemetry_log_live");
  governance.recordAudit({
    actor: getActor(req),
    action: "telemetry_log_scan",
    entity_type: "discovery",
    entity_id: null,
    entity_name: "API Gateway Logs",
    summary: `Analyzed ${result.lines_inspected} log line(s): ${result.findings.length} AI provider(s), ${newCount} new, ${mergedCount} merged.`,
  });
  res.json({ ...result, new_systems: newCount, updated_systems: mergedCount });
});

// Configurable Governance Policies & Violations
app.get("/policies", requireAuth, (_req: Request, res: Response) => {
  res.json(policies.listPolicies());
});

app.post("/policies", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const code = typeof body?.code === "string" ? body.code.trim() : "";
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  const ruleType = body?.rule_type;
  const sev = body?.severity;
  const allowedSev: readonly PolicySeverity[] = ["critical", "high", "medium", "low"];

  if (!code || !title || !description) {
    res.status(422).json({ detail: "Fields 'code', 'title', and 'description' are required." });
    return;
  }
  if (typeof ruleType !== "string" || !(VALID_POLICY_RULES as readonly string[]).includes(ruleType)) {
    res.status(422).json({ detail: `Invalid rule_type. Expected: ${VALID_POLICY_RULES.join(", ")}` });
    return;
  }
  if (typeof sev !== "string" || !(allowedSev as readonly string[]).includes(sev)) {
    res.status(422).json({ detail: `Invalid severity. Expected: ${allowedSev.join(", ")}` });
    return;
  }

  try {
    const created = policies.createPolicy({
      code,
      title,
      description,
      rule_type: ruleType as PolicyRuleType,
      severity: sev as PolicySeverity,
      enabled: body?.enabled !== false,
      threshold_days:
        typeof body?.threshold_days === "number" && Number.isFinite(body.threshold_days)
          ? Math.max(1, Math.round(body.threshold_days))
          : null,
    });
    governance.recordAudit({
      actor: getActor(req),
      action: "policy_created",
      entity_type: "governance",
      entity_id: created.id,
      entity_name: created.code,
      summary: `Created policy '${created.title}' (${created.severity}).`,
    });
    res.status(201).json(created);
  } catch (err) {
    const msg = err instanceof Error && /UNIQUE/i.test(err.message)
      ? `Policy code '${code}' already exists.`
      : "Failed to save policy.";
    res.status(409).json({ detail: msg });
  }
});

app.patch("/policies/:id", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const allowedSev: readonly PolicySeverity[] = ["critical", "high", "medium", "low"];
  const updated = policies.updatePolicy(req.params.id, {
    title: typeof body?.title === "string" ? body.title : undefined,
    description: typeof body?.description === "string" ? body.description : undefined,
    severity:
      typeof body?.severity === "string" && (allowedSev as readonly string[]).includes(body.severity)
        ? (body.severity as PolicySeverity)
        : undefined,
    enabled: typeof body?.enabled === "boolean" ? body.enabled : undefined,
    threshold_days:
      typeof body?.threshold_days === "number" && Number.isFinite(body.threshold_days)
        ? Math.max(1, Math.round(body.threshold_days))
        : undefined,
  });
  if (!updated) {
    res.status(404).json({ detail: "Policy not found." });
    return;
  }
  governance.recordAudit({
    actor: getActor(req),
    action: "policy_updated",
    entity_type: "governance",
    entity_id: updated.id,
    entity_name: updated.code,
    summary: `Updated policy '${updated.code}' (enabled=${updated.enabled}, severity=${updated.severity}).`,
  });
  res.json(updated);
});

app.delete("/policies/:id", requireAuth, requireRole("admin"), (req: Request, res: Response) => {
  const deleted = policies.deletePolicy(req.params.id);
  if (!deleted) {
    res.status(404).json({ detail: "Policy not found." });
    return;
  }
  governance.recordAudit({
    actor: getActor(req),
    action: "policy_deleted",
    entity_type: "governance",
    entity_id: req.params.id,
    entity_name: req.params.id,
    summary: "Deleted governance policy.",
  });
  res.json({ deleted: true });
});

app.get("/policies/violations", requireAuth, (_req: Request, res: Response) => {
  res.json(policies.evaluateViolations(service.listSystems(), governance.listVendors()));
});

// Background Monitoring Scheduler & Alerts
app.get("/scheduler", requireAuth, (_req: Request, res: Response) => {
  res.json(scheduler.getSchedule());
});

app.post("/scheduler", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const updated = scheduler.updateSchedule({
    enabled: typeof body?.enabled === "boolean" ? body.enabled : undefined,
    frequency_minutes:
      typeof body?.frequency_minutes === "number" && Number.isFinite(body.frequency_minutes)
        ? body.frequency_minutes
        : undefined,
    include_code: typeof body?.include_code === "boolean" ? body.include_code : undefined,
    include_saas: typeof body?.include_saas === "boolean" ? body.include_saas : undefined,
    include_api: typeof body?.include_api === "boolean" ? body.include_api : undefined,
    stale_audit_days:
      typeof body?.stale_audit_days === "number" && Number.isFinite(body.stale_audit_days)
        ? body.stale_audit_days
        : undefined,
  });
  governance.recordAudit({
    actor: getActor(req),
    action: "scheduler_updated",
    entity_type: "discovery",
    entity_id: updated.id,
    entity_name: "Scan Schedule",
    summary: `Schedule updated (enabled=${updated.enabled}, every ${updated.frequency_minutes}m).`,
  });
  res.json(updated);
});

app.post("/scheduler/run-now", requireAuth, requireRole("admin", "governor"), async (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const rawMode = String(req.query.mode ?? body?.mode ?? "").trim().toLowerCase();
  const mode = rawMode === "live" ? "live" : rawMode === "demo" ? "demo" : undefined;
  const result = await executeScheduledScan(getActor(req), mode);
  res.json({
    schedule: scheduler.getSchedule(),
    ...result,
  });
});

app.get("/alerts", requireAuth, (req: Request, res: Response) => {
  const includeResolved = parseBooleanParam(req.query.include_resolved, false);
  syncLiveAlerts();
  res.json(scheduler.listAlerts(includeResolved));
});

app.post("/alerts/:id/acknowledge", requireAuth, requireRole("admin", "governor", "auditor"), (req: Request, res: Response) => {
  const updated = scheduler.acknowledgeAlert(req.params.id);
  if (!updated) {
    res.status(404).json({ detail: "Alert not found." });
    return;
  }
  governance.recordAudit({
    actor: getActor(req),
    action: "alert_acknowledged",
    entity_type: "governance",
    entity_id: updated.id,
    entity_name: updated.alert_key,
    summary: `Acknowledged alert: ${updated.title}.`,
  });
  res.json(updated);
});

// Deterministic Governance Intelligence, Maturity & Relationship Graph
app.get("/intelligence/maturity", requireAuth, (_req: Request, res: Response) => {
  const systems = service.listSystems();
  const vendors = governance.listVendors();
  const incidents = governance.listIncidents();
  const violations = policies.evaluateViolations(systems, vendors);
  res.json(computeGovernanceMaturity({ systems, vendors, incidents, violations }));
});

app.get("/intelligence/graph", requireAuth, (_req: Request, res: Response) => {
  res.json(buildRelationshipGraph(service.listSystems(), governance.listIncidents()));
});

app.post("/intelligence/ask", requireAuth, (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const question = typeof body?.question === "string" ? body.question.slice(0, 300) : "";
  const systems = service.listSystems();
  const vendors = governance.listVendors();
  const incidents = governance.listIncidents();
  const violations = policies.evaluateViolations(systems, vendors);
  res.json(answerGovernanceQuestion({ question, systems, vendors, incidents, violations }));
});

app.get("/analytics", requireAuth, (_req: Request, res: Response) => {
  res.json(governance.buildAnalytics(service.listSystems()));
});

app.get("/search", requireAuth, (req: Request, res: Response) => {
  const q = typeof req.query.q === "string" ? req.query.q : "";
  res.json(runNaturalLanguageSearch(service.listSystems(), q));
});

app.get("/compliance/frameworks", requireAuth, (_req: Request, res: Response) => {
  res.json(
    buildComplianceEvaluations(
      service.listSystems(),
      governance.listVendors(),
      governance.listIncidents(),
    ),
  );
});

app.get("/compliance/questionnaires", requireAuth, (req: Request, res: Response) => {
  const frameworkId = typeof req.query.framework_id === "string" && req.query.framework_id.trim()
    ? req.query.framework_id.trim()
    : undefined;
  res.json(governance.listQuestionnaireResponses(frameworkId));
});

app.post("/compliance/questionnaires", requireAuth, requireRole("admin", "governor", "auditor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const frameworkId = typeof body?.framework_id === "string" ? body.framework_id.trim() : "";
  const questionId = typeof body?.question_id === "string" ? body.question_id.trim() : "";
  const questionText = typeof body?.question_text === "string" ? body.question_text.trim() : "";
  const response = typeof body?.response === "string" ? body.response.trim() : "";
  const allowedResponses = ["yes", "partial", "no", "n_a"];
  if (!frameworkId || !questionId || !questionText) {
    res.status(422).json({ detail: "Fields 'framework_id', 'question_id', and 'question_text' are required." });
    return;
  }
  if (!allowedResponses.includes(response)) {
    res.status(422).json({ detail: `Invalid response. Expected one of: ${allowedResponses.join(", ")}` });
    return;
  }
  const saved = governance.saveQuestionnaireResponse({
    framework_id: frameworkId,
    question_id: questionId,
    question_text: questionText,
    response: response as "yes" | "partial" | "no" | "n_a",
    owner: typeof body?.owner === "string" && body.owner.trim() ? body.owner.trim() : null,
    evidence_note: typeof body?.evidence_note === "string" && body.evidence_note.trim() ? body.evidence_note.trim() : null,
    updated_by: getActor(req),
  });
  governance.recordAudit({
    actor: getActor(req),
    action: "questionnaire_updated",
    entity_type: "governance",
    entity_id: saved.id,
    entity_name: `${saved.framework_id}:${saved.question_id}`,
    summary: `Recorded questionnaire response '${saved.response}' for ${saved.framework_id} (${saved.question_id}).`,
  });
  res.json(saved);
});

app.get("/governance/decisions", requireAuth, (_req: Request, res: Response) => {
  res.json(governance.listDecisions());
});

app.post("/governance/decisions", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const systemId = typeof body?.system_id === "string" ? body.system_id : "";
  const system = service.get(systemId);
  if (!system) {
    res.status(404).json({ detail: "Affected AI system not found" });
    return;
  }
  const validDecisions = ["approve", "reject", "request_changes", "exception_granted"];
  const decision = typeof body?.decision === "string" ? body.decision : "";
  if (!validDecisions.includes(decision)) {
    res.status(422).json({ detail: `Invalid decision. Expected: ${validDecisions.join(", ")}` });
    return;
  }
  const rationale = typeof body?.rationale === "string" ? body.rationale.trim() : "";
  if (!rationale) {
    res.status(422).json({ detail: "Governance decision requires a written rationale" });
    return;
  }
  const reviewer =
    typeof body?.reviewer === "string" && body.reviewer.trim()
      ? body.reviewer.trim()
      : getActor(req);
  const reviewDue = typeof body?.review_due === "string" && body.review_due.trim() ? body.review_due.trim() : null;

  const record = governance.recordDecision({
    system_id: system.id,
    system_name: system.name,
    decision: decision as GovernanceDecision["decision"],
    reviewer,
    rationale,
    review_due: reviewDue,
  });

  let nextStatus = system.status;
  let nextShadow = system.is_shadow;
  if (decision === "approve") {
    nextStatus = SystemStatus.APPROVED;
    nextShadow = false;
  } else if (decision === "reject") {
    nextStatus = SystemStatus.RESTRICTED;
  } else if (decision === "request_changes") {
    nextStatus = SystemStatus.UNDER_REVIEW;
  } else if (decision === "exception_granted") {
    nextStatus = SystemStatus.UNDER_REVIEW;
    nextShadow = false;
  }
  service.updateSystem(system.id, { status: nextStatus, is_shadow: nextShadow });
  governance.recordSystemChange({
    system_id: system.id,
    system_name: system.name,
    change_type: "governance_decision",
    actor: reviewer,
    summary: `Decision '${decision}': ${rationale}`,
    changes: { decision, status: nextStatus, is_shadow: nextShadow, review_due: reviewDue },
  });
  if (decision === "approve" || decision === "exception_granted") {
    service.markAudited(system.id);
  }

  governance.recordAudit({
    actor: getActor(req),
    action: `governance_${decision}`,
    entity_type: "governance",
    entity_id: system.id,
    entity_name: system.name,
    summary: `Decision '${decision}' recorded by ${reviewer}: ${rationale.slice(0, 120)}`,
  });

  res.json(record);
});

app.get("/vendors", requireAuth, (_req: Request, res: Response) => {
  res.json(governance.listVendors());
});

app.post("/vendors", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body.name !== "string" || !body.name.trim()) {
    res.status(422).json({ detail: "Vendor 'name' is required" });
    return;
  }
  const allowedApproval = ["approved", "under_review", "restricted", "unreviewed"];
  const allowedTier = ["low", "medium", "high", "unknown"];
  const allowedDpa = ["signed", "pending", "missing", "not_required"];
  const allowedOptOut = ["confirmed", "unknown", "not_available"];

  const record = governance.upsertVendor({
    id: typeof body.id === "string" ? body.id : undefined,
    name: body.name,
    ai_provider_type: typeof body.ai_provider_type === "string" ? body.ai_provider_type : undefined,
    approval_status: allowedApproval.includes(String(body.approval_status))
      ? (body.approval_status as VendorProfile["approval_status"])
      : undefined,
    risk_tier: allowedTier.includes(String(body.risk_tier))
      ? (body.risk_tier as VendorProfile["risk_tier"])
      : undefined,
    dpa_status: allowedDpa.includes(String(body.dpa_status))
      ? (body.dpa_status as VendorProfile["dpa_status"])
      : undefined,
    training_opt_out: allowedOptOut.includes(String(body.training_opt_out))
      ? (body.training_opt_out as VendorProfile["training_opt_out"])
      : undefined,
    security_notes: typeof body.security_notes === "string" ? body.security_notes : undefined,
    last_reviewed: typeof body.last_reviewed === "string" && body.last_reviewed.trim() ? body.last_reviewed.trim() : undefined,
    next_review_due: typeof body.next_review_due === "string" && body.next_review_due.trim() ? body.next_review_due.trim() : undefined,
  });

  governance.recordAudit({
    actor: getActor(req),
    action: "vendor_saved",
    entity_type: "vendor",
    entity_id: record.id,
    entity_name: record.name,
    summary: `Saved vendor profile (approval=${record.approval_status}, dpa=${record.dpa_status}, tier=${record.risk_tier}).`,
  });
  res.json(record);
});

app.delete("/vendors/:id", requireAuth, requireRole("admin"), (req: Request, res: Response) => {
  const deleted = governance.deleteVendor(req.params.id);
  if (!deleted) {
    res.status(404).json({ detail: "Vendor profile not found" });
    return;
  }
  governance.recordAudit({
    actor: getActor(req),
    action: "vendor_deleted",
    entity_type: "vendor",
    entity_id: req.params.id,
    entity_name: req.params.id,
    summary: "Deleted vendor profile.",
  });
  res.json({ deleted: true });
});

app.get("/incidents", requireAuth, (_req: Request, res: Response) => {
  res.json(governance.listIncidents());
});

app.post("/incidents", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body.title !== "string" || !body.title.trim()) {
    res.status(422).json({ detail: "Incident 'title' is required" });
    return;
  }
  if (typeof body.description !== "string" || !body.description.trim()) {
    res.status(422).json({ detail: "Incident 'description' is required" });
    return;
  }
  const allowedCats = ["data_exposure", "shadow_api", "policy_violation", "hallucination_bias", "security_prompt", "vendor_outage", "other"];
  const allowedSev = ["critical", "high", "medium", "low"];
  const category = allowedCats.includes(String(body.category))
    ? (body.category as AIIncident["category"])
    : "other";
  const severity = allowedSev.includes(String(body.severity))
    ? (body.severity as AIIncident["severity"])
    : "medium";
  const affectedIds = parseStringArray(body.affected_system_ids);
  const affectedNames = affectedIds
    .map((id) => service.get(id)?.name)
    .filter((n): n is string => Boolean(n));

  const incident = governance.createIncident({
    title: body.title,
    category,
    severity,
    description: body.description,
    affected_system_ids: affectedIds,
    affected_system_names: affectedNames,
    reporter:
      typeof body.reporter === "string" && body.reporter.trim()
        ? body.reporter.trim()
        : getActor(req),
    remediation_plan: typeof body.remediation_plan === "string" ? body.remediation_plan : null,
  });

  governance.recordAudit({
    actor: getActor(req),
    action: "incident_created",
    entity_type: "incident",
    entity_id: incident.id,
    entity_name: incident.title,
    summary: `Logged ${incident.severity} severity AI incident (${incident.category}).`,
  });
  res.json(incident);
});

app.patch("/incidents/:id", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const allowedStatus = ["open", "investigating", "mitigated", "resolved"];
  const allowedSev = ["critical", "high", "medium", "low"];
  const updated = governance.updateIncident(req.params.id, {
    status: allowedStatus.includes(String(body?.status))
      ? (body?.status as AIIncident["status"])
      : undefined,
    severity: allowedSev.includes(String(body?.severity))
      ? (body?.severity as AIIncident["severity"])
      : undefined,
    remediation_plan:
      typeof body?.remediation_plan === "string" ? body.remediation_plan : undefined,
    note: typeof body?.note === "string" ? body.note : undefined,
    actor: getActor(req),
  });
  if (!updated) {
    res.status(404).json({ detail: "Incident not found" });
    return;
  }
  governance.recordAudit({
    actor: getActor(req),
    action: "incident_updated",
    entity_type: "incident",
    entity_id: updated.id,
    entity_name: updated.title,
    summary: `Updated incident status to '${updated.status}'.`,
  });
  res.json(updated);
});

app.get("/audit-log", requireAuth, requireRole("admin", "governor", "auditor"), (req: Request, res: Response) => {
  const limitParam = Number.parseInt(String(req.query.limit ?? "100"), 10);
  const limit = Number.isFinite(limitParam) ? Math.min(500, Math.max(1, limitParam)) : 100;
  res.json(governance.listAuditLog(limit));
});

app.get("/snapshot", requireAuth, (_req: Request, res: Response) => {
  res.json(service.snapshot());
});

app.get("/exports/history", requireAuth, requireRole("admin", "governor", "auditor"), (req: Request, res: Response) => {
  const limitParam = Number.parseInt(String(req.query.limit ?? "50"), 10);
  const limit = Number.isFinite(limitParam) ? Math.min(200, Math.max(1, limitParam)) : 50;
  res.json(governance.listExportHistory(limit));
});

app.get("/audit/export", requireAuth, requireRole("admin", "governor", "auditor"), (req: Request, res: Response) => {
  const base = service.exportAuditJson();
  const payload = {
    ...base,
    export_version: "2.4.0",
    enterprise_summary: {
      frameworks: buildComplianceEvaluations(
        service.listSystems(),
        governance.listVendors(),
        governance.listIncidents(),
      ).map((f) => ({ id: f.id, name: f.name, version: f.version, readiness_pct: f.readiness_pct })),
      vendor_count: governance.vendorCount(),
      open_incidents: governance.listIncidents().filter((i) => i.status !== "resolved").length,
      governance_decisions: governance.listDecisions().length,
      questionnaire_responses: governance.listQuestionnaireResponses().length,
    },
  };
  const serialized = JSON.stringify(payload);
  const checksum = createHash("sha256").update(serialized).digest("hex");
  if (String(req.query.preview ?? "") !== "1") {
    governance.recordExport({
      format: "json",
      report_version: "2.4.0",
      actor: getActor(req),
      record_count: base.systems.length,
      filter_summary: "full_register",
      checksum_sha256: checksum,
    });
  }
  res.setHeader("X-Export-SHA256", checksum);
  res.json(payload);
});

app.get("/evidence", requireAuth, (req: Request, res: Response) => {
  const entityType = typeof req.query.entity_type === "string" && req.query.entity_type.trim()
    ? req.query.entity_type.trim()
    : undefined;
  const entityId = typeof req.query.entity_id === "string" && req.query.entity_id.trim()
    ? req.query.entity_id.trim()
    : undefined;
  res.json(governance.listEvidence(entityType, entityId));
});

app.post("/evidence", requireAuth, requireRole("admin", "governor", "auditor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const entityType = typeof body?.entity_type === "string" ? body.entity_type.trim() : "";
  const entityId = typeof body?.entity_id === "string" ? body.entity_id.trim() : "";
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const refType = typeof body?.reference_type === "string" ? body.reference_type.trim() : "";
  const refValue = typeof body?.reference_value === "string" ? body.reference_value.trim() : "";

  if (!["system", "vendor", "incident", "compliance"].includes(entityType)) {
    res.status(422).json({ detail: "Invalid entity_type. Expected: system, vendor, incident, compliance." });
    return;
  }
  if (!["url", "document_ref", "ticket"].includes(refType)) {
    res.status(422).json({ detail: "Invalid reference_type. Expected: url, document_ref, ticket." });
    return;
  }
  if (!entityId || !title || !refValue) {
    res.status(422).json({ detail: "Fields 'entity_id', 'title', and 'reference_value' are required." });
    return;
  }
  if (refType === "url") {
    try {
      const u = new URL(refValue);
      if (u.protocol !== "http:" && u.protocol !== "https:") {
        res.status(422).json({ detail: "Evidence URLs must use http:// or https://." });
        return;
      }
    } catch {
      res.status(422).json({ detail: "Evidence URL is not a valid absolute URL." });
      return;
    }
  }
  const actor = getActor(req);
  const created = governance.addEvidence({
    entity_type: entityType as "system" | "vendor" | "incident" | "compliance",
    entity_id: entityId,
    title,
    reference_type: refType as "url" | "document_ref" | "ticket",
    reference_value: refValue,
    notes: typeof body?.notes === "string" ? body.notes : null,
    added_by: actor,
  });
  governance.recordAudit({
    actor,
    action: "evidence_attached",
    entity_type: entityType === "compliance" ? "governance" : (entityType as "system" | "vendor" | "incident"),
    entity_id: entityId,
    entity_name: title,
    summary: `Attached ${refType} evidence '${title}' to ${entityType}:${entityId}.`,
  });
  res.status(201).json(created);
});

app.delete("/evidence/:id", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const ok = governance.deleteEvidence(req.params.id);
  if (!ok) {
    res.status(404).json({ detail: "Evidence attachment not found." });
    return;
  }
  governance.recordAudit({
    actor: getActor(req),
    action: "evidence_removed",
    entity_type: "governance",
    entity_id: req.params.id,
    entity_name: req.params.id,
    summary: "Removed evidence attachment reference.",
  });
  res.json({ deleted: true, id: req.params.id });
});

app.get("/organization/settings", requireAuth, (_req: Request, res: Response) => {
  res.json(governance.getOrganizationSettings());
});

app.patch("/organization/settings", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body !== "object") {
    res.status(422).json({ detail: "Request body must be a JSON object." });
    return;
  }
  const patch: Parameters<typeof governance.updateOrganizationSettings>[0] = {};
  if (typeof body.organization_name === "string") {
    if (!body.organization_name.trim()) {
      res.status(422).json({ detail: "organization_name cannot be empty." });
      return;
    }
    patch.organization_name = body.organization_name.trim();
  }
  if (typeof body.default_framework_id === "string" && body.default_framework_id.trim()) {
    patch.default_framework_id = body.default_framework_id.trim();
  }
  if (body.default_review_days !== undefined) {
    const days = Number(body.default_review_days);
    if (!Number.isInteger(days) || days < 7 || days > 365) {
      res.status(422).json({ detail: "default_review_days must be an integer between 7 and 365." });
      return;
    }
    patch.default_review_days = days;
  }
  if (body.audit_retention_days !== undefined) {
    const ret = Number(body.audit_retention_days);
    if (!Number.isInteger(ret) || ret < 30 || ret > 3650) {
      res.status(422).json({ detail: "audit_retention_days must be an integer between 30 and 3650." });
      return;
    }
    patch.audit_retention_days = ret;
  }
  if (body.ai_officer_contact !== undefined) {
    patch.ai_officer_contact = typeof body.ai_officer_contact === "string" ? body.ai_officer_contact : null;
  }
  if (typeof body.environment_label === "string" && body.environment_label.trim()) {
    patch.environment_label = body.environment_label.trim();
  }
  const actor = getActor(req);
  const updated = governance.updateOrganizationSettings(patch, actor);
  governance.recordAudit({
    actor,
    action: "organization_settings_updated",
    entity_type: "governance",
    entity_id: "default",
    entity_name: updated.organization_name,
    summary: `Updated organization governance settings (${Object.keys(patch).join(", ") || "no changes"}).`,
  });
  res.json(updated);
});

function buildLiveExecutiveReport() {
  const org = governance.getOrganizationSettings();
  const systems = service.listSystems();
  const vendors = governance.listVendors();
  const incidents = governance.listIncidents();
  const frameworks = buildComplianceEvaluations(systems, vendors, incidents);
  const violations = policies.evaluateViolations(systems, vendors);
  const maturity = computeGovernanceMaturity({ systems, vendors, incidents, violations });
  return buildExecutiveReport({
    organization_name: org.organization_name,
    environment_label: org.environment_label,
    ai_officer_contact: org.ai_officer_contact,
    systems,
    vendors,
    incidents,
    frameworks,
    violations,
    maturity,
    evidenceCount: governance.listEvidence().length,
    questionnaireCount: governance.listQuestionnaireResponses().length,
  });
}

app.get("/reports/executive", requireAuth, requireRole("admin", "governor", "auditor"), (req: Request, res: Response) => {
  const report = buildLiveExecutiveReport();
  const serialized = JSON.stringify(report);
  const checksum = createHash("sha256").update(serialized).digest("hex");
  if (String(req.query.download ?? "") === "1") {
    governance.recordExport({
      format: "executive_json",
      report_version: "2.5.0",
      actor: getActor(req),
      record_count: report.kpis.total_systems,
      filter_summary: "executive_summary",
      checksum_sha256: checksum,
    });
    res.setHeader("Content-Disposition", 'attachment; filename="inventorypulse-executive-report.json"');
  }
  res.setHeader("X-Export-SHA256", checksum);
  res.json(report);
});

app.get("/audit/export.csv", requireAuth, requireRole("admin", "governor", "auditor"), (req: Request, res: Response) => {
  const csv = service.exportAuditCsv();
  const checksum = createHash("sha256").update(csv).digest("hex");
  if (String(req.query.preview ?? "") !== "1") {
    governance.recordExport({
      format: "csv",
      report_version: "2.5.0",
      actor: getActor(req),
      record_count: service.listSystems().length,
      filter_summary: "full_register",
      checksum_sha256: checksum,
    });
  }
  res.setHeader("X-Export-SHA256", checksum);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="inventorypulse-ai-register.csv"');
  res.send(csv);
});

app.get("/audit/export.xlsx", requireAuth, requireRole("admin", "governor", "auditor"), async (req: Request, res: Response) => {
  try {
    const systems = service.listSystems();
    const vendors = governance.listVendors();
    const incidents = governance.listIncidents();
    const frameworks = buildComplianceEvaluations(systems, vendors, incidents);
    const executive = buildLiveExecutiveReport();
    const buffer = await buildExcelAuditWorkbook({
      executive,
      systems,
      frameworks,
      vendors,
      incidents,
      questionnaires: governance.listQuestionnaireResponses(),
      evidence: governance.listEvidence(),
    });
    const checksum = createHash("sha256").update(buffer).digest("hex");
    governance.recordExport({
      format: "xlsx",
      report_version: "2.5.0",
      actor: getActor(req),
      record_count: systems.length,
      filter_summary: "multi_sheet_workbook",
      checksum_sha256: checksum,
    });
    res.setHeader("X-Export-SHA256", checksum);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="inventorypulse-audit-workbook.xlsx"');
    res.send(buffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to generate Excel workbook";
    logEvent("error", "excel_export_failed", { error: msg });
    res.status(500).json({ detail: "Failed to generate Excel workbook." });
  }
});

app.post("/audit/import", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const result = service.importAuditJson(req.body);
  if (result.imported === 0 && result.updated === 0) {
    res.status(422).json({ detail: "No valid AI system records found in payload" });
    return;
  }
  governance.recordAudit({
    actor: getActor(req),
    action: "register_imported",
    entity_type: "import",
    entity_id: null,
    entity_name: "JSON Import",
    summary: `Imported ${result.imported} new and updated ${result.updated} existing system(s).`,
  });
  res.json(result);
});

app.get("/openapi.json", (_req: Request, res: Response) => {
  res.json(openApiSpec);
});

app.get("/docs", (_req: Request, res: Response) => {
  const docsFile = path.join(publicDir, "docs.html");
  if (fs.existsSync(docsFile)) {
    res.sendFile(docsFile);
    return;
  }
  res.redirect(302, "/docs.html");
});

app.use(express.static(publicDir));

app.get("/", (_req: Request, res: Response) => {
  const indexFile = path.join(publicDir, "index.html");
  if (fs.existsSync(indexFile)) {
    res.sendFile(indexFile);
    return;
  }
  res.redirect(302, "/index.html");
});

// Safe global error handler (never leaks stack traces or DB internals)
app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
  logEvent("error", "unhandled_server_error", {
    method: req.method,
    path: req.path,
    error: err.message,
  });
  res.status(500).json({ detail: "Internal server error" });
});

export function resetService(): InventoryPulseService {
  scheduler.stop();
  db.close();
  db = new InventoryDatabase(":memory:");
  service = new InventoryPulseService(new InventoryRepository(db));
  governance = new EnterpriseGovernanceStore(db);
  auth = new AuthService(db);
  policies = new PolicyEngine(db);
  scheduler = new MonitoringScheduler(db);
  scheduler.attachRunner(() => {
    void executeScheduledScan("Background Scheduler").catch((err) => {
      logEvent("error", "scheduled_scan_failed", {
        error: err instanceof Error ? err.message : "unknown",
      });
    });
  });
  return service;
}

export { app, auth, db, governance, policies, scheduler, service };
export default app;

const port = Number.parseInt(process.env.PORT ?? "3000", 10);
const host = process.env.HOST ?? "0.0.0.0";

if (!process.env.VERCEL && process.env.NODE_ENV !== "test") {
  app.listen(port, host, () => {
    logEvent("info", "server_started", {
      url: `http://${host}:${port}`,
      storage: db.location,
      migrations_applied: db.listMigrations().length,
      auth_enabled: isAuthEnabled(),
      version: "2.6.0",
    });
  });
}
