import express, { type NextFunction, type Request, type Response } from "express";
import { createHash } from "node:crypto";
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
import { runLiveLocalCodeScan } from "./src/connectors/localCode.js";
import { analyzeSaasCatalog, probeConfiguredSaasApis } from "./src/connectors/saasCatalog.js";
import {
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
const publicDir = path.resolve(__dirname, __dirname.endsWith("dist") ? "../public" : "public");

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

function executeScheduledScan(actor = "Background Scheduler") {
  const sched = scheduler.getSchedule();
  const report = service.runContinuousPulse({
    include_code: sched.include_code,
    include_saas: sched.include_saas,
    include_api: sched.include_api,
  });
  if (sched.include_code) governance.recordConnectorRun("code_scan");
  if (sched.include_saas) governance.recordConnectorRun("saas_scan");
  if (sched.include_api) governance.recordConnectorRun("api_telemetry");
  const alerts = syncLiveAlerts();
  scheduler.recordRunResult("ok");
  governance.recordAudit({
    actor,
    action: "scheduled_pulse_completed",
    entity_type: "discovery",
    entity_id: report.pulse_id,
    entity_name: "Scheduled Pulse",
    summary: `Pulse finished: ${report.new_shadow_systems} new, ${report.updated_systems} merged, ${alerts.length} active alert(s).`,
  });
  return { report, alerts_count: alerts.length };
}

scheduler.attachRunner(() => {
  executeScheduledScan("Background Scheduler");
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

app.get("/systems", requireAuth, (req: Request, res: Response) => {
  const shadowOnly = parseBooleanParam(req.query.shadow_only, false);
  const statusParam = req.query.status;
  let statusFilter: SystemStatus | undefined;

  if (statusParam !== undefined && statusParam !== "") {
    if (!isSystemStatus(statusParam)) {
      res.status(422).json({
        detail: `Invalid status. Expected one of: ${Object.values(SystemStatus).join(", ")}`,
      });
      return;
    }
    statusFilter = statusParam;
  }

  res.json(service.listSystems(shadowOnly, statusFilter));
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

app.post("/pulse", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const incCode = parseBooleanParam(req.query.include_code ?? body?.include_code, true);
  const incSaas = parseBooleanParam(req.query.include_saas ?? body?.include_saas, true);
  const incApi = parseBooleanParam(req.query.include_api ?? body?.include_api, true);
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

app.post("/scheduler/run-now", requireAuth, requireRole("admin", "governor"), (req: Request, res: Response) => {
  const result = executeScheduledScan(getActor(req));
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

app.get("/audit/export.csv", requireAuth, requireRole("admin", "governor", "auditor"), (req: Request, res: Response) => {
  const csv = service.exportAuditCsv();
  const checksum = createHash("sha256").update(csv).digest("hex");
  if (String(req.query.preview ?? "") !== "1") {
    governance.recordExport({
      format: "csv",
      report_version: "2.4.0",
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
  res.sendFile(path.join(publicDir, "docs.html"));
});

app.use(express.static(publicDir));

app.get("/", (_req: Request, res: Response) => {
  res.sendFile(path.join(publicDir, "index.html"));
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
    executeScheduledScan("Background Scheduler");
  });
  return service;
}

export { app, auth, db, governance, policies, scheduler, service };

const port = Number.parseInt(process.env.PORT ?? "3000", 10);
const host = process.env.HOST ?? "0.0.0.0";

if (process.env.NODE_ENV !== "test") {
  app.listen(port, host, () => {
    logEvent("info", "server_started", {
      url: `http://${host}:${port}`,
      storage: db.location,
      migrations_applied: db.listMigrations().length,
      auth_enabled: isAuthEnabled(),
      version: "2.4.0",
    });
  });
}
