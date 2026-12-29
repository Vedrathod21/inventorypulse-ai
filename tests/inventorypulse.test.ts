import assert from "node:assert/strict";
import {
  APITelemetryDiscovery,
  CodeScanDiscovery,
  SaaSScanDiscovery,
  ShadowAIDetector,
} from "../src/discovery.js";
import { createAISystem, RiskLevel, SystemStatus } from "../src/models.js";
import { InventoryRepository } from "../src/repository.js";
import { InventoryPulseService } from "../src/service.js";

function makeService(): InventoryPulseService {
  return new InventoryPulseService(new InventoryRepository());
}

const tests: Array<[string, () => void | Promise<void>]> = [
  [
    "register and get",
    () => {
      const svc = makeService();
      const saved = svc.register(
        createAISystem({
          name: "Test LLM Gateway",
          owner: "Platform",
          risk_level: RiskLevel.LIMITED,
          models_used: ["gpt-4o"],
        }),
      );
      assert.ok(saved.id);
      const fetched = svc.get(saved.id);
      assert.ok(fetched);
      assert.equal(fetched.name, "Test LLM Gateway");
      assert.equal(fetched.owner, "Platform");
    },
  ],
  [
    "duplicate name merges",
    () => {
      const svc = makeService();
      svc.register(createAISystem({ name: "Shared Bot", is_shadow: true, evidence: ["scan1"] }));
      svc.register(
        createAISystem({
          name: "Shared Bot",
          owner: "Ops",
          evidence: ["scan2"],
          models_used: ["claude"],
        }),
      );
      const systems = svc.listSystems();
      assert.equal(systems.length, 1);
      assert.equal(systems[0].owner, "Ops");
      assert.ok(systems[0].evidence.includes("scan1"));
      assert.ok(systems[0].evidence.includes("scan2"));
      assert.ok(systems[0].models_used.includes("claude"));
    },
  ],
  [
    "code scan discovers shadow",
    () => {
      const result = new CodeScanDiscovery().scan();
      assert.equal(result.source, "code_scan");
      assert.ok(result.systems_found.length >= 1);
      assert.ok(result.systems_found.some((s) => s.is_shadow));
    },
  ],
  [
    "saas scan finds embedded",
    () => {
      const result = new SaaSScanDiscovery().scan();
      assert.ok(result.systems_found.some((s) => s.is_embedded));
      assert.ok(result.systems_found.some((s) => Boolean(s.vendor)));
    },
  ],
  [
    "api telemetry scan",
    () => {
      const result = new APITelemetryDiscovery().scan();
      assert.ok(result.systems_found.length >= 1);
    },
  ],
  [
    "continuous pulse",
    () => {
      const svc = makeService();
      const report = svc.runContinuousPulse();
      assert.ok(report.new_shadow_systems >= 1);
      assert.ok(["healthy", "attention_required", "gaps_present"].includes(report.inventory_health));
      const snap = svc.snapshot();
      assert.ok(snap.total_systems >= 1);
      assert.ok(snap.shadow_count >= 1);
    },
  ],
  [
    "mark audited clears shadow flag",
    () => {
      const svc = makeService();
      const saved = svc.register(
        createAISystem({ name: "Shadow Tool", is_shadow: true, status: SystemStatus.SHADOW }),
      );
      const audited = svc.markAudited(saved.id);
      assert.ok(audited);
      assert.ok(audited.last_audited);
      assert.equal(audited.is_shadow, false);
      assert.equal(audited.status, SystemStatus.UNDER_REVIEW);
    },
  ],
  [
    "risk update",
    () => {
      const svc = makeService();
      const sys = svc.register(
        createAISystem({ name: "Risk Target", risk_level: RiskLevel.UNKNOWN }),
      );
      const updated = svc.updateRisk(sys.id, RiskLevel.HIGH, "high-risk");
      assert.ok(updated);
      assert.equal(updated.risk_level, RiskLevel.HIGH);
      assert.equal(updated.eu_ai_act_category, "high-risk");
    },
  ],
  [
    "audit export structure",
    () => {
      const svc = makeService();
      svc.register(
        createAISystem({
          name: "Export Me",
          owner: "Compliance",
          risk_level: RiskLevel.LIMITED,
          is_shadow: false,
        }),
      );
      const data = svc.exportAuditJson();
      assert.ok(data.brand.startsWith("Cloud Dynasty"));
      assert.ok("summary" in data);
      assert.ok("systems" in data);
      assert.ok(data.summary.total_systems >= 1);
      JSON.stringify(data);
    },
  ],
  [
    "audit ready false with gaps",
    () => {
      const svc = makeService();
      svc.register(
        createAISystem({ name: "No Owner", is_shadow: true, risk_level: RiskLevel.UNKNOWN }),
      );
      const snap = svc.snapshot();
      assert.equal(snap.audit_ready, false);
      assert.ok(snap.gaps.length >= 1);
    },
  ],
  [
    "audit ready true when clean",
    () => {
      const svc = makeService();
      svc.register(
        createAISystem({
          name: "Clean System",
          owner: "Legal",
          risk_level: RiskLevel.MINIMAL,
          is_shadow: false,
          status: SystemStatus.APPROVED,
        }),
      );
      const snap = svc.snapshot();
      assert.equal(snap.audit_ready, true);
    },
  ],
  [
    "detector orchestration",
    () => {
      const results = new ShadowAIDetector().runPulse();
      assert.equal(results.length, 3);
      const sources = new Set(results.map((r) => r.source));
      assert.equal(sources.size, 3);
    },
  ],
  [
    "list shadow only",
    () => {
      const svc = makeService();
      svc.register(createAISystem({ name: "Visible", is_shadow: false, owner: "A" }));
      svc.register(createAISystem({ name: "Hidden AI", is_shadow: true }));
      const shadows = svc.listSystems(true);
      assert.equal(shadows.length, 1);
      assert.equal(shadows[0].name, "Hidden AI");
    },
  ],
  [
    "name validation",
    () => {
      assert.throws(() => createAISystem({ name: "   " }));
    },
  ],
  [
    "repository delete",
    () => {
      const repo = new InventoryRepository();
      const sys = createAISystem({ name: "Temp" });
      repo.upsert(sys);
      assert.equal(repo.count(), 1);
      assert.equal(repo.delete(sys.id), true);
      assert.equal(repo.count(), 0);
      assert.equal(repo.delete("nonexistent"), false);
    },
  ],
  [
    "update system full metadata",
    () => {
      const svc = makeService();
      const sys = svc.register(createAISystem({ name: "Legal Assistant", is_shadow: true }));
      const updated = svc.updateSystem(sys.id, {
        owner: "Legal Ops",
        department: "Legal",
        vendor: "Internal",
        risk_level: RiskLevel.HIGH,
        eu_ai_act_category: "Annex III",
        compliance_notes: "DPIA completed",
        is_shadow: false,
        status: SystemStatus.UNDER_REVIEW,
        models_used: ["gpt-4o"],
      });
      assert.ok(updated);
      assert.equal(updated.owner, "Legal Ops");
      assert.equal(updated.risk_level, RiskLevel.HIGH);
      assert.equal(updated.compliance_notes, "DPIA completed");
      assert.equal(updated.is_shadow, false);
    },
  ],
  [
    "bulk update assigns owner and audits",
    () => {
      const svc = makeService();
      const a = svc.register(createAISystem({ name: "Tool A", is_shadow: true }));
      const b = svc.register(createAISystem({ name: "Tool B", is_shadow: true }));
      svc.bulkUpdate({ ids: [a.id, b.id], action: "assign_owner", owner: "AI Governance" });
      const res = svc.bulkUpdate({ ids: [a.id, b.id], action: "mark_audited" });
      assert.equal(res.updated, 2);
      assert.equal(svc.get(a.id)?.owner, "AI Governance");
      assert.equal(svc.get(b.id)?.is_shadow, false);
      assert.ok(svc.get(a.id)?.last_audited);
    },
  ],
  [
    "custom signal ingestion records pulse history",
    () => {
      const svc = makeService();
      const report = svc.ingestCustomSignals("code_scan", [
        { name: "Finance Copilot", path: "apps/fin.py", models: ["gpt-4o-mini"], is_shadow: true },
      ]);
      assert.equal(report.new_shadow_systems, 1);
      assert.equal(svc.listPulses().length, 1);
      assert.equal(svc.listSystems().length, 1);
    },
  ],
  [
    "export csv and import json roundtrip",
    () => {
      const svc = makeService();
      svc.register(
        createAISystem({
          name: 'Quoted "Bot", v1',
          owner: "Ops",
          risk_level: RiskLevel.LIMITED,
          is_shadow: false,
        }),
      );
      const csv = svc.exportAuditCsv();
      assert.ok(csv.includes('"Quoted ""Bot"", v1"'));
      const jsonExport = svc.exportAuditJson();

      const fresh = makeService();
      const imported = fresh.importAuditJson(jsonExport);
      assert.equal(imported.imported, 1);
      assert.equal(fresh.listSystems()[0].owner, "Ops");
    },
  ],
  [
    "csv formula injection cells are neutralized",
    async () => {
      const { sanitizeCsvCell } = await import("../src/enterprise.js");
      assert.equal(sanitizeCsvCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
      assert.equal(sanitizeCsvCell("+SUM(A1:A2)"), "'+SUM(A1:A2)");
      assert.equal(sanitizeCsvCell("@malicious"), "'@malicious");
      assert.equal(sanitizeCsvCell("normal text"), "normal text");
    },
  ],
  [
    "risk intelligence engine scores shadow high-risk domain higher",
    async () => {
      const { evaluateSystemRisk } = await import("../src/riskEngine.js");
      const clean = createAISystem({
        name: "Internal Formatter",
        owner: "Platform",
        risk_level: RiskLevel.MINIMAL,
        is_shadow: false,
        last_audited: new Date().toISOString(),
      });
      const risky = createAISystem({
        name: "HR Candidate Resume Ranker",
        owner: null,
        is_shadow: true,
        risk_level: RiskLevel.UNKNOWN,
        data_categories: ["candidate_pii", "employee"],
      });
      const cleanAssessment = evaluateSystemRisk(clean);
      const riskyAssessment = evaluateSystemRisk(risky);
      assert.ok(riskyAssessment.score > cleanAssessment.score);
      assert.equal(riskyAssessment.recommended_level, RiskLevel.HIGH);
      assert.equal(riskyAssessment.source, "automated_rule_engine");
      assert.equal(riskyAssessment.review_priority, "P0");
    },
  ],
  [
    "compliance frameworks evaluate live gaps honestly",
    async () => {
      const { buildComplianceEvaluations, EnterpriseGovernanceStore } = await import(
        "../src/enterprise.js"
      );
      const gov = new EnterpriseGovernanceStore();
      const sys = createAISystem({
        name: "Shadow SaaS Bot",
        vendor: "UnlistedVendor",
        is_shadow: true,
        is_embedded: true,
        risk_level: RiskLevel.UNKNOWN,
      });
      const frameworks = buildComplianceEvaluations([sys], gov.listVendors(), gov.listIncidents());
      assert.equal(frameworks.length, 6);
      assert.ok(frameworks.some((f) => f.id === "soc_2"));
      assert.ok(frameworks.some((f) => f.id === "iso_27001"));
      const eu = frameworks.find((f) => f.id === "eu_ai_act");
      assert.ok(eu);
      assert.ok(eu.readiness_pct < 100);
      assert.ok(eu.controls.some((c) => c.status === "gap"));
    },
  ],
  [
    "natural language search interprets governance filters",
    async () => {
      const { runNaturalLanguageSearch } = await import("../src/enterprise.js");
      const a = createAISystem({ name: "Shadow Bot", is_shadow: true, owner: null });
      const b = createAISystem({ name: "Approved Agent", is_shadow: false, owner: "CX", status: SystemStatus.APPROVED });
      const res = runNaturalLanguageSearch([a, b], "shadow missing owner");
      assert.equal(res.matches.length, 1);
      assert.equal(res.matches[0].name, "Shadow Bot");
      assert.ok(res.applied_filters.length >= 2);
    },
  ],
  [
    "enterprise store tracks vendors, incidents, decisions, and audit log",
    async () => {
      const { EnterpriseGovernanceStore } = await import("../src/enterprise.js");
      const gov = new EnterpriseGovernanceStore();
      const v = gov.upsertVendor({ name: "Acme AI", dpa_status: "signed", approval_status: "approved" });
      assert.equal(gov.listVendors().length, 1);
      assert.equal(v.dpa_status, "signed");

      const inc = gov.createIncident({
        title: "Unapproved API key in repo",
        category: "shadow_api",
        severity: "high",
        description: "Detected hardcoded key usage during review.",
      });
      assert.equal(inc.source, "manual_registration");
      const updatedInc = gov.updateIncident(inc.id, { status: "resolved", note: "Key rotated" });
      assert.equal(updatedInc?.status, "resolved");
      assert.equal(updatedInc?.timeline.length, 3);

      const dec = gov.recordDecision({
        system_id: "sys-1",
        system_name: "Demo",
        decision: "approve",
        reviewer: "CISO",
        rationale: "Controls verified.",
      });
      assert.equal(dec.decision, "approve");

      gov.recordAudit({
        actor: "CISO",
        action: "test_event",
        entity_type: "governance",
        entity_id: dec.id,
        entity_name: "Demo",
        summary: "Verified audit entry.",
      });
      assert.equal(gov.auditLog.length, 1);
      assert.ok(gov.getConnectors().some((c) => c.mode === "simulated"));
      assert.ok(gov.getConnectors().some((c) => c.mode === "live_unconfigured"));
    },
  ],
  [
    "sqlite file persistence and versioned migrations survive reopen",
    async () => {
      const fs = await import("node:fs");
      const os = await import("node:os");
      const path = await import("node:path");
      const { InventoryDatabase } = await import("../src/db/database.js");
      const { EnterpriseGovernanceStore } = await import("../src/enterprise.js");

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ip-db-test-"));
      const dbFile = path.join(tmpDir, "test.db");

      try {
        const db1 = new InventoryDatabase(dbFile);
        const migrations = db1.listMigrations();
        assert.equal(migrations.length, 6);
        const svc1 = new InventoryPulseService(new InventoryRepository(db1));
        const gov1 = new EnterpriseGovernanceStore(db1);
        const saved = svc1.register(createAISystem({ name: "Persisted Bot", owner: "Infra" }));
        gov1.upsertVendor({ name: "DurableVendor", approval_status: "approved", dpa_status: "signed" });
        gov1.recordAudit({
          actor: "Tester",
          action: "persist_check",
          entity_type: "system",
          entity_id: saved.id,
          entity_name: saved.name,
          summary: "Stored to WAL SQLite file.",
        });
        db1.close();

        // Reopen DB from disk and verify durability and idempotent migrations
        const db2 = new InventoryDatabase(dbFile);
        assert.equal(db2.listMigrations().length, 6);
        const svc2 = new InventoryPulseService(new InventoryRepository(db2));
        const gov2 = new EnterpriseGovernanceStore(db2);
        assert.equal(svc2.get(saved.id)?.name, "Persisted Bot");
        assert.equal(gov2.listVendors().length, 1);
        assert.equal(gov2.listAuditLog(10).length, 1);
        db2.close();
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  ],
  [
    "scrypt password hashing and first-run admin setup lock",
    async () => {
      const { InventoryDatabase } = await import("../src/db/database.js");
      const { AuthService, AuthError, hashPassword, verifyPassword } = await import("../src/auth.js");

      const h = hashPassword("StrongPass!2026");
      assert.ok(h.startsWith("scrypt$"));
      assert.equal(verifyPassword("StrongPass!2026", h), true);
      assert.equal(verifyPassword("WrongPass", h), false);

      const db = new InventoryDatabase(":memory:");
      const auth = new AuthService(db);
      assert.equal(auth.requiresSetup(), true);

      const session = auth.setupInitialAdmin({
        email: "admin@example.com",
        display_name: "Lead Admin",
        password: "AdminPassword!1",
      });
      assert.equal(session.user.role, "admin");
      assert.equal(auth.requiresSetup(), false);
      assert.ok(auth.verifyToken(session.token));

      // Second setup attempt must fail with 409
      assert.throws(
        () => auth.setupInitialAdmin({ email: "second@example.com", password: "AdminPassword!2" }),
        (err: unknown) => err instanceof AuthError && err.status === 409,
      );

      // Logout revokes token
      auth.revokeToken(session.token);
      assert.equal(auth.verifyToken(session.token), null);

      db.close();
    },
  ],
  [
    "rbac user creation, role safety guards, and env passcode override",
    async () => {
      const { InventoryDatabase } = await import("../src/db/database.js");
      const { AuthService, AuthError } = await import("../src/auth.js");

      const db = new InventoryDatabase(":memory:");
      const auth = new AuthService(db);
      const admin = auth.setupInitialAdmin({
        email: "root@example.com",
        display_name: "Root",
        password: "RootPassword!1",
      });
      const viewer = auth.createUser({
        email: "viewer@example.com",
        display_name: "Viewer User",
        role: "viewer",
        password: "ViewerPassword!1",
      });

      // Cannot demote or delete self / last admin
      assert.throws(
        () => auth.updateUserRole(admin.user.user_id!, "viewer", admin.user.user_id),
        (err: unknown) => err instanceof AuthError && err.status === 409,
      );
      assert.throws(
        () => auth.deleteUser(admin.user.user_id!, admin.user.user_id),
        (err: unknown) => err instanceof AuthError && err.status === 409,
      );

      // Viewer login works and password_hash is never exposed in listUsers()
      const viewerLogin = auth.login({ email: "viewer@example.com", password: "ViewerPassword!1" });
      assert.equal(viewerLogin.user.role, "viewer");
      const users = auth.listUsers();
      assert.equal(users.length, 2);
      assert.equal("password_hash" in users[0], false);

      // ADMIN_PASSCODE overrides fallback admin login
      process.env.ADMIN_PASSCODE = "EnvOverride#99";
      try {
        assert.equal(auth.getStatus().auth_mode, "env_override");
        assert.throws(
          () => auth.login({ email: "root@example.com", password: "RootPassword!1" }),
          (err: unknown) => err instanceof AuthError && err.status === 401,
        );
        const envSession = auth.login({ password: "EnvOverride#99" });
        assert.equal(envSession.user.auth_source, "env_passcode");
        assert.equal(envSession.user.role, "admin");
      } finally {
        delete process.env.ADMIN_PASSCODE;
      }

      // Deleting viewer succeeds and revokes viewer session
      assert.equal(auth.deleteUser(viewer.id, admin.user.user_id), true);
      assert.equal(auth.verifyToken(viewerLogin.token), null);
      db.close();
    },
  ],
  [
    "http server enforces 401 unauthenticated and 403 role permissions",
    async () => {
      process.env.NODE_ENV = "test";
      process.env.ENABLE_AUTH = "true";
      const { app, resetService } = await import("../server.js");
      resetService();

      const server = await new Promise<import("node:http").Server>((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
      const addr = server.address() as import("node:net").AddressInfo;
      const base = `http://127.0.0.1:${addr.port}`;

      try {
        // Public health works
        const health = await fetch(`${base}/health`);
        assert.equal(health.status, 200);

        // Protected route rejects unauthenticated access
        const unauth = await fetch(`${base}/systems`);
        assert.equal(unauth.status, 401);

        // Setup initial admin
        const setupRes = await fetch(`${base}/auth/setup`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "admin@corp.test",
            display_name: "Corp Admin",
            password: "AdminPassword!9",
          }),
        });
        assert.equal(setupRes.status, 201);
        const { token: adminToken } = (await setupRes.json()) as { token: string };

        // Second setup attempt locked
        const setupLock = await fetch(`${base}/auth/setup`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "evil@corp.test",
            display_name: "Evil",
            password: "EvilPassword!9",
          }),
        });
        assert.equal(setupLock.status, 409);

        // Create viewer and auditor accounts
        const createViewer = await fetch(`${base}/auth/users`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
          body: JSON.stringify({
            email: "viewer@corp.test",
            display_name: "Read Only",
            role: "viewer",
            password: "ViewerPassword!9",
          }),
        });
        assert.equal(createViewer.status, 201);

        const viewerLogin = await fetch(`${base}/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "viewer@corp.test", password: "ViewerPassword!9" }),
        });
        const { token: viewerToken } = (await viewerLogin.json()) as { token: string };

        // Viewer can read systems but cannot mutate, view audit log, or manage users
        assert.equal((await fetch(`${base}/systems`, { headers: { Authorization: `Bearer ${viewerToken}` } })).status, 200);
        assert.equal(
          (
            await fetch(`${base}/systems`, {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${viewerToken}` },
              body: JSON.stringify({ name: "Blocked System" }),
            })
          ).status,
          403,
        );
        assert.equal((await fetch(`${base}/audit-log`, { headers: { Authorization: `Bearer ${viewerToken}` } })).status, 403);
        assert.equal((await fetch(`${base}/auth/users`, { headers: { Authorization: `Bearer ${viewerToken}` } })).status, 403);

        // Admin can access migrations and register system
        assert.equal((await fetch(`${base}/db/migrations`, { headers: { Authorization: `Bearer ${adminToken}` } })).status, 200);
        assert.equal(
          (
            await fetch(`${base}/systems`, {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
              body: JSON.stringify({ name: "Allowed System" }),
            })
          ).status,
          200,
        );
      } finally {
        delete process.env.ENABLE_AUTH;
        server.close();
      }
    },
  ],
  [
    "github live connector detects AI SDKs, validates repo/branch, and returns 503 unconfigured",
    async () => {
      const { detectAiSdksInContent, runLiveGitHubScan, ConnectorNotConfiguredError } = await import(
        "../src/connectors/github.js"
      );

      const detected = detectAiSdksInContent('{"dependencies":{"openai":"^4.0.0","@anthropic-ai/sdk":"^0.30.0"}}');
      assert.ok(detected.sdks.includes("openai"));
      assert.ok(detected.sdks.includes("anthropic"));
      assert.ok(detected.modelsHint.includes("gpt-family"));

      const origToken = process.env.GITHUB_TOKEN;
      const origRepo = process.env.GITHUB_REPO;
      delete process.env.GITHUB_TOKEN;
      delete process.env.GITHUB_REPO;
      try {
        await assert.rejects(
          () => runLiveGitHubScan(),
          (err: unknown) => err instanceof ConnectorNotConfiguredError && err.status === 503,
        );
      } finally {
        if (origToken !== undefined) process.env.GITHUB_TOKEN = origToken;
        if (origRepo !== undefined) process.env.GITHUB_REPO = origRepo;
      }

      await assert.rejects(
        () => runLiveGitHubScan({ token: "tok", repo: "https://evil.test/foo" }),
        /Invalid GITHUB_REPO/,
      );
      await assert.rejects(
        () => runLiveGitHubScan({ token: "tok", repo: "org/repo", branch: "../etc" }),
        /Invalid branch/,
      );

      const pkgBase64 = Buffer.from(JSON.stringify({ dependencies: { openai: "^4.20.0", langchain: "^0.3.0" } })).toString("base64");
      const mockFetch = async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes("/git/trees/")) {
          return new Response(JSON.stringify({ tree: [{ path: "package.json", type: "blob", size: 120 }] }), { status: 200 });
        }
        return new Response(JSON.stringify({ encoding: "base64", content: pkgBase64 }), { status: 200 });
      };

      const res = await runLiveGitHubScan({
        token: "fake-token",
        repo: "acme/ai-service",
        branch: "main",
        fetchImpl: mockFetch as typeof fetch,
      });
      assert.equal(res.files_inspected, 1);
      assert.equal(res.findings.length, 1);
      assert.ok(res.findings[0].confidence >= 80);
      assert.equal(res.systems_found.length, 1);
      assert.equal(res.systems_found[0].is_shadow, true);
    },
  ],
  [
    "policy engine seeds defaults, supports CRUD, and evaluates violations",
    async () => {
      const { InventoryDatabase } = await import("../src/db/database.js");
      const { PolicyEngine } = await import("../src/policies.js");
      const { createAISystem, RiskLevel, SystemStatus } = await import("../src/models.js");

      const db = new InventoryDatabase(":memory:");
      const engine = new PolicyEngine(db);
      const seeded = engine.listPolicies();
      assert.equal(seeded.length, 6);

      const custom = engine.createPolicy({
        code: "pol-007",
        title: "Strict Freshness",
        description: "Audit within 30 days",
        rule_type: "audit_freshness",
        severity: "high",
        threshold_days: 30,
      });
      assert.equal(custom.code, "POL-007");

      const sys = createAISystem({
        name: "Unowned Shadow",
        is_shadow: true,
        is_embedded: true,
        vendor: "MysterySaaS",
        risk_level: RiskLevel.HIGH,
        status: SystemStatus.SHADOW,
        compliance_notes: "",
      });

      const violations = engine.evaluateViolations([sys], []);
      const codes = new Set(violations.map((v) => v.policy_code));
      assert.ok(codes.has("POL-001")); // require_owner
      assert.ok(codes.has("POL-002")); // no_shadow_ai
      assert.ok(codes.has("POL-004")); // high_risk_docs
      assert.ok(codes.has("POL-005")); // embedded_vendor_dpa
      assert.ok(codes.has("POL-006")); // audit_freshness
      assert.ok(codes.has("POL-007")); // custom audit_freshness

      const disabled = engine.updatePolicy(custom.id, { enabled: false });
      assert.equal(disabled?.enabled, false);
      assert.ok(!engine.evaluateViolations([sys], []).some((v) => v.policy_code === "POL-007"));
      assert.equal(engine.deletePolicy(custom.id), true);
      db.close();
    },
  ],
  [
    "monitoring scheduler persists config, syncs alerts, preserves ack, and auto-resolves",
    async () => {
      const { InventoryDatabase } = await import("../src/db/database.js");
      const { MonitoringScheduler } = await import("../src/scheduler.js");
      const { createAISystem, RiskLevel, SystemStatus } = await import("../src/models.js");

      const db = new InventoryDatabase(":memory:");
      const sched = new MonitoringScheduler(db);
      const updated = sched.updateSchedule({ enabled: true, frequency_minutes: 2, stale_audit_days: 3 });
      assert.equal(updated.frequency_minutes, 5); // clamped
      assert.equal(updated.stale_audit_days, 7); // clamped
      assert.ok(updated.next_run_at);

      const shadow = createAISystem({ name: "Rogue Bot", is_shadow: true, risk_level: RiskLevel.UNKNOWN, status: SystemStatus.SHADOW });
      const active = sched.syncAlerts({ systems: [shadow], vendors: [], incidents: [], violations: [] });
      const shadowAlert = active.find((a) => a.alert_key === "shadow_ai_unresolved");
      assert.ok(shadowAlert);

      const acked = sched.acknowledgeAlert(shadowAlert!.id);
      assert.equal(acked?.status, "acknowledged");
      const stillAcked = sched.syncAlerts({ systems: [shadow], vendors: [], incidents: [], violations: [] });
      assert.equal(stillAcked.find((a) => a.id === shadowAlert!.id)?.status, "acknowledged");

      // Fix shadow state -> alert auto-resolves
      const fixed = createAISystem({
        name: "Rogue Bot",
        is_shadow: false,
        last_audited: new Date().toISOString(),
        risk_level: RiskLevel.MINIMAL,
        status: SystemStatus.APPROVED,
      });
      const cleared = sched.syncAlerts({ systems: [fixed], vendors: [], incidents: [], violations: [] });
      assert.equal(cleared.find((a) => a.alert_key === "shadow_ai_unresolved"), undefined);
      sched.stop();
      db.close();
    },
  ],
  [
    "intelligence engine computes maturity score, relationship graph, and deterministic Q&A",
    async () => {
      const { computeGovernanceMaturity, buildRelationshipGraph, answerGovernanceQuestion } = await import(
        "../src/intelligence.js"
      );
      const { createAISystem, RiskLevel, SystemStatus } = await import("../src/models.js");

      const sys = createAISystem({
        name: "Support Copilot",
        owner: "CX Ops",
        department: "Support",
        vendor: "Zendesk",
        models_used: ["gpt-4o"],
        risk_level: RiskLevel.LIMITED,
        status: SystemStatus.APPROVED,
        is_shadow: false,
        last_audited: new Date().toISOString(),
      });
      const vendors = [
        {
          id: "v1",
          name: "Zendesk",
          ai_provider_type: "SaaS",
          approval_status: "approved" as const,
          risk_tier: "medium" as const,
          dpa_status: "missing" as const,
          training_opt_out: "unknown" as const,
          security_notes: null,
          last_reviewed: null,
          next_review_due: null,
          updated_at: new Date().toISOString(),
        },
      ];
      const maturity = computeGovernanceMaturity({ systems: [sys], vendors, incidents: [], violations: [] });
      assert.ok(maturity.overall_score >= 70 && maturity.overall_score <= 100);
      assert.equal(maturity.dimensions.length, 5);

      const graph = buildRelationshipGraph([sys], []);
      assert.equal(graph.summary.systems, 1);
      assert.equal(graph.summary.vendors, 1);
      assert.equal(graph.summary.models, 1);
      assert.equal(graph.summary.departments, 1);
      assert.equal(graph.edges.length, 3);

      const ans = answerGovernanceQuestion({
        question: "Which vendors are missing a DPA?",
        systems: [sys],
        vendors,
        incidents: [],
        violations: [],
      });
      assert.equal(ans.mode, "deterministic_live_query");
      assert.ok(ans.answer.includes("1 of 1"));
    },
  ],
  [
    "http endpoints expose policies, scheduler, alerts, intelligence, and honest 503 github scan",
    async () => {
      process.env.NODE_ENV = "test";
      delete process.env.ENABLE_AUTH;
      delete process.env.GITHUB_TOKEN;
      delete process.env.GITHUB_REPO;
      const { app, resetService, scheduler } = await import("../server.js");
      resetService();

      const server = await new Promise<import("node:http").Server>((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
      const addr = server.address() as import("node:net").AddressInfo;
      const base = `http://127.0.0.1:${addr.port}`;

      try {
        const h = (await (await fetch(`${base}/health`)).json()) as { migrations_applied: number; auth_enabled: boolean };
        assert.equal(h.migrations_applied, 6);
        assert.equal(h.auth_enabled, false);

        const pols = (await (await fetch(`${base}/policies`)).json()) as unknown[];
        assert.equal(pols.length, 6);

        assert.equal((await fetch(`${base}/policies/violations`)).status, 200);
        assert.equal((await fetch(`${base}/scheduler`)).status, 200);
        assert.equal((await fetch(`${base}/alerts`)).status, 200);
        assert.equal((await fetch(`${base}/intelligence/maturity`)).status, 200);
        assert.equal((await fetch(`${base}/intelligence/graph`)).status, 200);

        const ask = await fetch(`${base}/intelligence/ask`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: "Show policy violations" }),
        });
        assert.equal(ask.status, 200);
        const askJson = (await ask.json()) as { mode: string };
        assert.equal(askJson.mode, "deterministic_live_query");

        const gh = await fetch(`${base}/connectors/github/scan`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        assert.equal(gh.status, 503);
      } finally {
        scheduler.stop();
        server.close();
      }
    },
  ],
  [
    "postgres adapter reports safe status without leaking credentials and throws 503 when unconfigured",
    async () => {
      const {
        getPostgresStatus,
        verifyPostgresConnection,
        syncSqliteToPostgres,
        PostgresNotConfiguredError,
      } = await import("../src/db/postgres.js");
      const { InventoryDatabase } = await import("../src/db/database.js");

      const orig = process.env.DATABASE_URL;
      delete process.env.DATABASE_URL;
      try {
        const st = getPostgresStatus();
        assert.equal(st.postgres_configured, false);
        assert.equal(st.active_runtime_engine, "sqlite_wal");

        await assert.rejects(
          () => verifyPostgresConnection(),
          (err: unknown) => err instanceof PostgresNotConfiguredError && err.status === 503,
        );
        const memDb = new InventoryDatabase(":memory:");
        await assert.rejects(
          () => syncSqliteToPostgres(memDb),
          (err: unknown) => err instanceof PostgresNotConfiguredError && err.status === 503,
        );
        memDb.close();

        process.env.DATABASE_URL = "postgres://admin:SuperSecretPass@db.internal.example:5432/invpulse?sslmode=require";
        const cfg = getPostgresStatus();
        assert.equal(cfg.postgres_configured, true);
        assert.equal(cfg.postgres_host, "db.internal.example");
        assert.equal(cfg.postgres_database, "invpulse");
        assert.equal(cfg.ssl_enabled, true);
        assert.ok(!JSON.stringify(cfg).includes("SuperSecretPass"));
      } finally {
        if (orig !== undefined) process.env.DATABASE_URL = orig;
        else delete process.env.DATABASE_URL;
      }
    },
  ],
  [
    "live local code scanner detects real AI SDK files and blocks path traversal",
    async () => {
      const fs = await import("node:fs");
      const os = await import("node:os");
      const path = await import("node:path");
      const { runLiveLocalCodeScan, resolveSafeScanRoot } = await import("../src/connectors/localCode.js");

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ip-local-scan-"));
      const origRoot = process.env.CODE_SCAN_ROOT;
      process.env.CODE_SCAN_ROOT = tmpDir;
      try {
        fs.writeFileSync(path.join(tmpDir, "package.json"), JSON.stringify({ dependencies: { openai: "^4.0.0" } }));
        fs.writeFileSync(path.join(tmpDir, "agent.py"), 'import anthropic\nclient = anthropic.Anthropic()\n');

        const res = runLiveLocalCodeScan();
        assert.equal(res.mode, "live");
        assert.equal(res.files_inspected, 2);
        assert.ok(res.findings.length >= 2);
        assert.ok(res.systems_found.some((s) => s.name.includes("openai")));
        assert.ok(res.systems_found.some((s) => s.name.includes("anthropic")));

        assert.throws(() => resolveSafeScanRoot("../../etc"), /within the configured workspace root/);
      } finally {
        if (origRoot !== undefined) process.env.CODE_SCAN_ROOT = origRoot;
        else delete process.env.CODE_SCAN_ROOT;
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  ],
  [
    "live SaaS catalog analyzer parses CSV/JSON exports and probes Slack/Notion honestly",
    async () => {
      const { analyzeSaasCatalog, probeConfiguredSaasApis } = await import("../src/connectors/saasCatalog.js");

      const csv = "name,owner\nSalesforce,Sales Ops\nNotion,\nUnknownInternalTool,IT\n";
      const resCsv = analyzeSaasCatalog(csv, "auto");
      assert.equal(resCsv.rows_inspected, 3);
      assert.equal(resCsv.matches.length, 2);
      assert.equal(resCsv.unmatched_count, 1);
      const sf = resCsv.systems_found.find((s) => s.name.includes("Salesforce"));
      const nt = resCsv.systems_found.find((s) => s.name.includes("Notion"));
      assert.equal(sf?.is_shadow, false);
      assert.equal(nt?.is_shadow, true);

      const jsonRes = analyzeSaasCatalog(JSON.stringify([{ app: "Zoom", owner: "Ops" }]), "json");
      assert.equal(jsonRes.matches.length, 1);

      const origSlack = process.env.SLACK_BOT_TOKEN;
      const origNotion = process.env.NOTION_TOKEN;
      delete process.env.SLACK_BOT_TOKEN;
      delete process.env.NOTION_TOKEN;
      try {
        const probes = await probeConfiguredSaasApis();
        assert.equal(probes.length, 2);
        assert.equal(probes.every((p) => !p.configured && !p.connected), true);
      } finally {
        if (origSlack !== undefined) process.env.SLACK_BOT_TOKEN = origSlack;
        if (origNotion !== undefined) process.env.NOTION_TOKEN = origNotion;
      }
    },
  ],
  [
    "live API gateway telemetry log analyzer extracts AI endpoints, hit counts, and model names",
    async () => {
      const { analyzeTelemetryLogs } = await import("../src/connectors/apiTelemetry.js");

      const logs = [
        '2026-12-29 POST https://api.openai.com/v1/chat/completions model="gpt-4o" status=200',
        '2026-12-29 POST https://api.openai.com/v1/chat/completions model="gpt-4o-mini" status=200',
        '2026-12-29 POST https://api.anthropic.com/v1/messages model="claude-3.5-sonnet" status=200',
        '2026-12-29 GET https://example.com/health status=200',
      ].join("\n");

      const res = analyzeTelemetryLogs(logs);
      assert.equal(res.lines_inspected, 4);
      assert.equal(res.findings.length, 2);
      const openai = res.findings.find((f) => f.provider === "OpenAI");
      assert.equal(openai?.hit_count, 2);
      assert.ok(openai?.models_detected.includes("gpt-4o"));
      assert.ok(openai?.models_detected.includes("gpt-4o-mini"));
      assert.equal(res.systems_found.length, 2);
    },
  ],
  [
    "http endpoints expose db status, postgres 503 guards, and live discovery workbench routes",
    async () => {
      process.env.NODE_ENV = "test";
      delete process.env.ENABLE_AUTH;
      delete process.env.DATABASE_URL;
      const { app, resetService, scheduler } = await import("../server.js");
      resetService();

      const server = await new Promise<import("node:http").Server>((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
      const addr = server.address() as import("node:net").AddressInfo;
      const base = `http://127.0.0.1:${addr.port}`;

      try {
        const dbStat = (await (await fetch(`${base}/db/status`)).json()) as {
          active_runtime_engine: string;
          postgres_configured: boolean;
        };
        assert.equal(dbStat.active_runtime_engine, "sqlite_wal");
        assert.equal(dbStat.postgres_configured, false);

        assert.equal((await fetch(`${base}/db/postgres/verify`, { method: "POST" })).status, 503);
        assert.equal((await fetch(`${base}/db/postgres/sync`, { method: "POST" })).status, 503);

        const localRes = await fetch(`${base}/connectors/code/scan-local`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        assert.equal(localRes.status, 200);

        const saasRes = await fetch(`${base}/connectors/saas/import`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ data: "name,owner\nSalesforce,Sales\nSlack," }),
        });
        assert.equal(saasRes.status, 200);
        const saasJson = (await saasRes.json()) as { matches: unknown[] };
        assert.equal(saasJson.matches.length, 2);

        const probeRes = await fetch(`${base}/connectors/saas/probe-live`, { method: "POST" });
        assert.equal(probeRes.status, 200);

        const telRes = await fetch(`${base}/connectors/telemetry/scan`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ logs: "POST https://api.openai.com/v1/chat/completions gpt-4o" }),
        });
        assert.equal(telRes.status, 200);
        const telJson = (await telRes.json()) as { findings: unknown[] };
        assert.equal(telJson.findings.length, 1);
      } finally {
        scheduler.stop();
        server.close();
      }
    },
  ],
  [
    "structured logger redacts sensitive keys and postgres DSN passwords",
    async () => {
      const { logEvent } = await import("../src/logger.js");
      const captured: string[] = [];
      const origLog = console.log;
      console.log = (line: string) => captured.push(String(line));
      try {
        logEvent("info", "test_event", {
          token: "secret-token-xyz",
          nested: { password: "pw-123", database_url: "postgres://admin:hiddenpass@db:5432/app" },
          dsn_note: "Failed connecting to postgresql://alice:MyRealPass@pg.internal:5432/invpulse",
          safe: "ok",
        });
      } finally {
        console.log = origLog;
      }
      assert.equal(captured.length, 1);
      const raw = captured[0];
      assert.ok(!raw.includes("secret-token-xyz"));
      assert.ok(!raw.includes("pw-123"));
      assert.ok(!raw.includes("hiddenpass"));
      assert.ok(!raw.includes("MyRealPass"));
      assert.ok(raw.includes("[REDACTED]"));
      const parsed = JSON.parse(raw) as { safe: string; event: string; level: string };
      assert.equal(parsed.safe, "ok");
      assert.equal(parsed.event, "test_event");
      assert.equal(parsed.level, "info");
    },
  ],
  [
    "v2.4.0 store persists system change history, export provenance, and compliance questionnaires",
    async () => {
      const { InventoryDatabase } = await import("../src/db/database.js");
      const { EnterpriseGovernanceStore } = await import("../src/enterprise.js");
      const mem = new InventoryDatabase(":memory:");
      try {
        const gov = new EnterpriseGovernanceStore(mem);
        gov.recordSystemChange({
          system_id: "sys-1",
          system_name: "Demo Copilot",
          change_type: "metadata_updated",
          actor: "tester",
          summary: "Assigned owner",
          changes: { owner: "AI Gov" },
        });
        const hist = gov.listSystemHistory("sys-1");
        assert.equal(hist.length, 1);
        assert.equal(hist[0].change_type, "metadata_updated");
        assert.equal((hist[0].changes as { owner: string }).owner, "AI Gov");

        gov.recordExport({
          format: "json",
          report_version: "2.4.0",
          actor: "auditor",
          record_count: 3,
          filter_summary: "full_register",
          checksum_sha256: "abc123",
        });
        const exps = gov.listExportHistory();
        assert.equal(exps.length, 1);
        assert.equal(exps[0].checksum_sha256, "abc123");

        const saved = gov.saveQuestionnaireResponse({
          framework_id: "soc_2",
          question_id: "CC6.1",
          question_text: "Are AI systems access-controlled?",
          response: "partial",
          owner: "Security",
          evidence_note: "IAM ticket 12",
          updated_by: "auditor",
        });
        assert.equal(saved.framework_id, "soc_2");
        assert.equal(saved.response, "partial");

        const updated = gov.saveQuestionnaireResponse({
          framework_id: "soc_2",
          question_id: "CC6.1",
          question_text: "Are AI systems access-controlled?",
          response: "yes",
          owner: "Security",
          evidence_note: "Closed",
          updated_by: "auditor",
        });
        assert.equal(updated.id, saved.id);
        const list = gov.listQuestionnaireResponses("soc_2");
        assert.equal(list.length, 1);
        assert.equal(list[0].response, "yes");
      } finally {
        mem.close();
      }
    },
  ],
  [
    "v2.4.0 HTTP routes record change history, SHA-256 export provenance, and questionnaires",
    async () => {
      process.env.NODE_ENV = "test";
      delete process.env.ENABLE_AUTH;
      const { app, resetService, scheduler } = await import("../server.js");
      resetService();

      const server = await new Promise<import("node:http").Server>((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
      const addr = server.address() as import("node:net").AddressInfo;
      const base = `http://127.0.0.1:${addr.port}`;

      try {
        const createRes = await fetch(`${base}/systems`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "History Tracked Bot", owner: "Platform" }),
        });
        assert.equal(createRes.status, 200);
        const sys = (await createRes.json()) as { id: string };

        assert.equal(
          (await fetch(`${base}/systems/${sys.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ department: "Security" }),
          })).status,
          200,
        );
        assert.equal(
          (await fetch(`${base}/systems/${sys.id}/risk?risk=high`, { method: "PATCH" })).status,
          200,
        );
        assert.equal(
          (await fetch(`${base}/systems/${sys.id}/audit`, { method: "POST" })).status,
          200,
        );
        const histRes = await fetch(`${base}/systems/${sys.id}/history`);
        assert.equal(histRes.status, 200);
        const hist = (await histRes.json()) as Array<{ change_type: string }>;
        assert.equal(hist.length, 3);
        assert.ok(hist.some((h) => h.change_type === "metadata_updated"));
        assert.ok(hist.some((h) => h.change_type === "risk_updated"));
        assert.ok(hist.some((h) => h.change_type === "audited"));

        // Preview export does NOT add provenance history entry
        const previewRes = await fetch(`${base}/audit/export?preview=1`);
        assert.equal(previewRes.status, 200);
        assert.ok(previewRes.headers.get("x-export-sha256"));
        const expBefore = (await (await fetch(`${base}/exports/history`)).json()) as unknown[];
        assert.equal(expBefore.length, 0);

        // Actual JSON & CSV downloads DO add SHA-256 provenance history entries
        const jsonDl = await fetch(`${base}/audit/export`);
        assert.equal(jsonDl.status, 200);
        const jsonHash = jsonDl.headers.get("x-export-sha256");
        assert.ok(jsonHash && jsonHash.length === 64);

        const csvDl = await fetch(`${base}/audit/export.csv`);
        assert.equal(csvDl.status, 200);
        const csvHash = csvDl.headers.get("x-export-sha256");
        assert.ok(csvHash && csvHash.length === 64);

        const expAfter = (await (await fetch(`${base}/exports/history`)).json()) as Array<{
          format: string;
          checksum_sha256: string;
        }>;
        assert.equal(expAfter.length, 2);

        // Questionnaires validation + save + list
        const badQ = await fetch(`${base}/compliance/questionnaires`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ framework_id: "soc_2", question_id: "CC1", question_text: "Test", response: "invalid" }),
        });
        assert.equal(badQ.status, 422);

        const okQ = await fetch(`${base}/compliance/questionnaires`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            framework_id: "iso_27001",
            question_id: "A.5.1",
            question_text: "Are AI policies approved by leadership?",
            response: "yes",
            owner: "CISO",
          }),
        });
        assert.equal(okQ.status, 200);
        const qList = (await (await fetch(`${base}/compliance/questionnaires?framework_id=iso_27001`)).json()) as unknown[];
        assert.equal(qList.length, 1);

        const fwList = (await (await fetch(`${base}/compliance/frameworks`)).json()) as Array<{ id: string }>;
        assert.equal(fwList.length, 6);
        assert.ok(fwList.some((f) => f.id === "soc_2"));
        assert.ok(fwList.some((f) => f.id === "iso_27001"));
      } finally {
        scheduler.stop();
        server.close();
      }
    },
  ],
  [
    "v2.5.0 HTTP routes deliver paginated queries, evidence attachments, org settings, executive report, and real .xlsx workbook",
    async () => {
      process.env.NODE_ENV = "test";
      delete process.env.ENABLE_AUTH;
      const { app, resetService, scheduler } = await import("../server.js");
      resetService();

      const server = await new Promise<import("node:http").Server>((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
      const addr = server.address() as import("node:net").AddressInfo;
      const base = `http://127.0.0.1:${addr.port}`;

      try {
        // Seed 3 systems for filtering/pagination
        for (const payload of [
          { name: "Alpha Risk Tool", department: "Finance", risk_level: "high" },
          { name: "Beta Support Bot", department: "Support", risk_level: "limited" },
          { name: "Gamma Finance Agent", department: "Finance", risk_level: "high" },
        ]) {
          assert.equal(
            (await fetch(`${base}/systems`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            })).status,
            200,
          );
        }

        // Paginated /systems/query
        const qRes = await fetch(`${base}/systems/query?department=Finance&limit=1&offset=0&sort_by=name`);
        assert.equal(qRes.status, 200);
        const qJson = (await qRes.json()) as { items: Array<{ name: string }>; total: number; has_more: boolean };
        assert.equal(qJson.total, 2);
        assert.equal(qJson.items.length, 1);
        assert.equal(qJson.items[0].name, "Alpha Risk Tool");
        assert.equal(qJson.has_more, true);

        const sysId = (
          (await (await fetch(`${base}/systems`)).json()) as Array<{ id: string }>
        )[0].id;

        // Evidence blocks unsafe javascript: URL
        const badEv = await fetch(`${base}/evidence`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            entity_type: "system",
            entity_id: sysId,
            title: "Bad Link",
            reference_type: "url",
            reference_value: "javascript:alert(1)",
          }),
        });
        assert.equal(badEv.status, 422);

        // Evidence accepts valid https URL and deletes cleanly
        const okEv = await fetch(`${base}/evidence`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            entity_type: "system",
            entity_id: sysId,
            title: "DPIA PDF",
            reference_type: "url",
            reference_value: "https://example.org/dpia-2026.pdf",
          }),
        });
        assert.equal(okEv.status, 201);
        const ev = (await okEv.json()) as { id: string };
        const evList = (await (await fetch(`${base}/evidence?entity_type=system&entity_id=${sysId}`)).json()) as unknown[];
        assert.equal(evList.length, 1);

        // Organization settings validation & persistence
        const badOrg = await fetch(`${base}/organization/settings`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ default_review_days: 2 }),
        });
        assert.equal(badOrg.status, 422);

        const okOrg = await fetch(`${base}/organization/settings`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            organization_name: "Cloud Dynasty Enterprise",
            default_framework_id: "soc_2",
            default_review_days: 60,
            ai_officer_contact: "governance@clouddynasty.example",
          }),
        });
        assert.equal(okOrg.status, 200);
        const org = (await okOrg.json()) as { organization_name: string; default_review_days: number };
        assert.equal(org.organization_name, "Cloud Dynasty Enterprise");
        assert.equal(org.default_review_days, 60);

        // Executive report
        const execRes = await fetch(`${base}/reports/executive?download=1`);
        assert.equal(execRes.status, 200);
        assert.ok((execRes.headers.get("x-export-sha256") ?? "").length === 64);
        const execJson = (await execRes.json()) as { organization: string; kpis: { total_systems: number } };
        assert.equal(execJson.organization, "Cloud Dynasty Enterprise");
        assert.equal(execJson.kpis.total_systems, 3);

        // Real Excel (.xlsx) workbook check (PK zip header)
        const xlsxRes = await fetch(`${base}/audit/export.xlsx`);
        assert.equal(xlsxRes.status, 200);
        assert.ok((xlsxRes.headers.get("x-export-sha256") ?? "").length === 64);
        assert.ok(xlsxRes.headers.get("content-type")?.includes("spreadsheetml"));
        const buf = Buffer.from(await xlsxRes.arrayBuffer());
        assert.equal(buf[0], 0x50); // 'P'
        assert.equal(buf[1], 0x4b); // 'K'
        assert.ok(buf.length > 4000);

        // Verify provenance recorded for executive_json + xlsx
        const expHist = (await (await fetch(`${base}/exports/history`)).json()) as Array<{ format: string }>;
        assert.ok(expHist.some((e) => e.format === "executive_json"));
        assert.ok(expHist.some((e) => e.format === "xlsx"));

        // Cleanup evidence
        assert.equal((await fetch(`${base}/evidence/${ev.id}`, { method: "DELETE" })).status, 200);
      } finally {
        scheduler.stop();
        server.close();
      }
    },
  ],
  [
    "v2.6.0 live connector pulse, Slack/Notion API discovery, SQLite VACUUM INTO backup, and Postgres SQL dump",
    async () => {
      const fs = await import("node:fs");
      const os = await import("node:os");
      const path = await import("node:path");
      const { InventoryDatabase } = await import("../src/db/database.js");
      const { generatePostgresSqlDump } = await import("../src/db/postgres.js");
      const { EnterpriseGovernanceStore } = await import("../src/enterprise.js");
      const { discoverLiveSaasFromApis } = await import("../src/connectors/saasCatalog.js");
      const { runLiveConnectorPulse } = await import("../src/connectors/livePulse.js");

      // 1. Mock Slack + Notion live API discovery
      const prevSlack = process.env.SLACK_BOT_TOKEN;
      const prevNotion = process.env.NOTION_TOKEN;
      const prevCatalog = process.env.SAAS_CATALOG_PATH;
      const prevTelemetry = process.env.TELEMETRY_LOG_PATH;
      const prevRoot = process.env.CODE_SCAN_ROOT;

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ip-v26-test-"));
      try {
        process.env.SLACK_BOT_TOKEN = "xoxb-test-token";
        process.env.NOTION_TOKEN = "secret_notion_test";

        const fakeFetch: typeof fetch = async (input) => {
          const url = String(input);
          if (url.includes("slack.com/api/auth.test")) {
            return new Response(JSON.stringify({ ok: true, team: "Cloud Dynasty", user: "ai-gov-bot" }), { status: 200 });
          }
          if (url.includes("slack.com/api/team.integrationLogs")) {
            return new Response(
              JSON.stringify({
                ok: true,
                logs: [{ app_type: "Slack AI Summarizer", service_type: "bot", user_name: "ops" }],
              }),
              { status: 200 },
            );
          }
          if (url.includes("api.notion.com/v1/users/me")) {
            return new Response(JSON.stringify({ name: "Workspace AI Bot", bot: { workspace_name: "Dynasty Wiki" } }), { status: 200 });
          }
          if (url.includes("api.notion.com/v1/search")) {
            return new Response(JSON.stringify({ results: [{ id: "pg-1" }, { id: "pg-2" }] }), { status: 200 });
          }
          return new Response("{}", { status: 404 });
        };

        const saasApi = await discoverLiveSaasFromApis(fakeFetch);
        assert.equal(saasApi.systems_found.length, 2);
        assert.ok(saasApi.systems_found.some((s) => s.name === "Slack AI"));
        assert.ok(saasApi.systems_found.some((s) => s.name === "Notion AI"));

        // 2. Contained SAAS_CATALOG_PATH + TELEMETRY_LOG_PATH + CODE_SCAN_ROOT live pulse
        fs.writeFileSync(path.join(tmpDir, "package.json"), JSON.stringify({ dependencies: { "@google/genai": "^1.0.0" } }));
        fs.writeFileSync(path.join(tmpDir, "sso-apps.csv"), "name,owner\nSalesforce,Sales Ops\n");
        fs.writeFileSync(
          path.join(tmpDir, "gateway.log"),
          '2026-12-29 POST https://api.openai.com/v1/chat/completions model="gpt-4o" status=200\n',
        );

        process.env.CODE_SCAN_ROOT = tmpDir;
        process.env.SAAS_CATALOG_PATH = "sso-apps.csv";
        process.env.TELEMETRY_LOG_PATH = "gateway.log";

        const dbFile = path.join(tmpDir, "live.db");
        const localDb = new InventoryDatabase(dbFile);
        const localRepo = new InventoryRepository(localDb);
        const localSvc = new InventoryPulseService(localRepo);
        const localGov = new EnterpriseGovernanceStore(localDb);

        const pulseRes = await runLiveConnectorPulse({
          service: localSvc,
          governance: localGov,
          fetchImpl: fakeFetch,
        });
        assert.equal(pulseRes.mode, "live");
        assert.equal(pulseRes.streams.length, 3);
        assert.ok(pulseRes.streams.every((s) => s.status === "ran_live"));
        assert.ok(localSvc.listSystems().some((s) => s.name.includes("Salesforce")));
        assert.ok(localSvc.listSystems().some((s) => s.name === "Slack AI"));
        assert.ok(localSvc.listSystems().some((s) => s.name === "Notion AI"));

        // 3. Online SQLite VACUUM INTO backup snapshot
        const backupFile = path.join(tmpDir, "backup.db");
        localDb.createBackupSnapshot(backupFile);
        const restoredDb = new InventoryDatabase(backupFile);
        const restoredSvc = new InventoryPulseService(new InventoryRepository(restoredDb));
        assert.equal(restoredSvc.listSystems().length, localSvc.listSystems().length);
        restoredDb.close();

        // 4. Complete 15-table PostgreSQL .sql dump with safe quote escaping
        localGov.getOrganizationSettings();
        localSvc.register(createAISystem({ name: "O'Connor AI Assistant", owner: "Legal's Team" }));
        const sqlDump = generatePostgresSqlDump(localDb);
        assert.ok(sqlDump.includes("CREATE TABLE IF NOT EXISTS ai_systems"));
        assert.ok(sqlDump.includes("INSERT INTO ai_systems"));
        assert.ok(sqlDump.includes("INSERT INTO organization_settings"));
        assert.ok(sqlDump.includes("O''Connor AI Assistant"));
        assert.ok(sqlDump.includes("Legal''s Team"));
        localDb.close();

        // 5. Path traversal check for SAAS_CATALOG_PATH
        delete process.env.SLACK_BOT_TOKEN;
        delete process.env.NOTION_TOKEN;
        process.env.SAAS_CATALOG_PATH = "../../etc/passwd";
        const traversalDb = new InventoryDatabase(":memory:");
        const traversalSvc = new InventoryPulseService(new InventoryRepository(traversalDb));
        const traversalGov = new EnterpriseGovernanceStore(traversalDb);
        const traversalPulse = await runLiveConnectorPulse({
          service: traversalSvc,
          governance: traversalGov,
          include_code: false,
          include_api: false,
          fetchImpl: fakeFetch,
        });
        const saasStream = traversalPulse.streams.find((s) => s.stream === "saas");
        assert.ok(saasStream?.detail.includes("within the workspace root"));
        assert.equal(saasStream?.status, "unconfigured");
        traversalDb.close();
      } finally {
        if (prevSlack === undefined) delete process.env.SLACK_BOT_TOKEN;
        else process.env.SLACK_BOT_TOKEN = prevSlack;
        if (prevNotion === undefined) delete process.env.NOTION_TOKEN;
        else process.env.NOTION_TOKEN = prevNotion;
        if (prevCatalog === undefined) delete process.env.SAAS_CATALOG_PATH;
        else process.env.SAAS_CATALOG_PATH = prevCatalog;
        if (prevTelemetry === undefined) delete process.env.TELEMETRY_LOG_PATH;
        else process.env.TELEMETRY_LOG_PATH = prevTelemetry;
        if (prevRoot === undefined) delete process.env.CODE_SCAN_ROOT;
        else process.env.CODE_SCAN_ROOT = prevRoot;
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  ],
  [
    "HTTP v2.6.0 /connectors/diagnostics, /pulse?mode=live, /db/sqlite/backup/download, and /db/postgres/dump.sql",
    async () => {
      process.env.NODE_ENV = "test";
      delete process.env.ENABLE_AUTH;
      const { app, resetService, scheduler } = await import("../server.js");
      resetService();
      const server = await new Promise<import("node:http").Server>((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
      const address = server.address() as import("node:net").AddressInfo;
      const base = `http://127.0.0.1:${address.port}`;

      try {
        const spec = (await (await fetch(`${base}/openapi.json`)).json()) as { info: { version: string } };
        assert.equal(spec.info.version, "2.6.0");

        const diag = (await (await fetch(`${base}/connectors/diagnostics`)).json()) as {
          storage: { sqlite_wal_active: boolean };
          connectors: {
            code_local_live: { live_ready: boolean };
            github_live: { public_repo_scan_ready: boolean };
          };
        };
        assert.equal(diag.storage.sqlite_wal_active, true);
        assert.equal(diag.connectors.code_local_live.live_ready, true);
        assert.equal(diag.connectors.github_live.public_repo_scan_ready, true);

        // Tokenless public GitHub scan auto-detects default_branch without Authorization header
        const { runLiveGitHubScan } = await import("../src/connectors/github.js");
        const { analyzeSaasCatalog } = await import("../src/connectors/saasCatalog.js");
        let sawAuthHeader = false;
        const pubPkg = Buffer.from(JSON.stringify({ dependencies: { "@google/genai": "^1.0.0" } })).toString("base64");
        const pubGh = await runLiveGitHubScan({
          repo: "public-org/genai-demo",
          fetchImpl: (async (input, init) => {
            const url = String(input);
            const hdrs = (init?.headers ?? {}) as Record<string, string>;
            if (hdrs.Authorization) sawAuthHeader = true;
            if (url.endsWith("/repos/public-org/genai-demo")) {
              return new Response(JSON.stringify({ default_branch: "master" }), { status: 200 });
            }
            if (url.includes("/git/trees/master")) {
              return new Response(JSON.stringify({ tree: [{ path: "package.json", type: "blob", size: 80 }] }), { status: 200 });
            }
            return new Response(JSON.stringify({ encoding: "base64", content: pubPkg }), { status: 200 });
          }) as typeof fetch,
        });
        assert.equal(sawAuthHeader, false);
        assert.equal(pubGh.authenticated, false);
        assert.equal(pubGh.branch, "master");
        assert.equal(pubGh.findings.length, 1);

        const saasExpanded = analyzeSaasCatalog(
          JSON.stringify({ apps: [{ name: "Cursor IDE", owner: "Platform" }, { name: "Snowflake Cortex" }] }),
          "json",
        );
        assert.equal(saasExpanded.matches.length, 2);
        assert.ok(saasExpanded.systems_found.some((s) => s.name === "Cursor AI IDE"));
        assert.ok(saasExpanded.systems_found.some((s) => s.name === "Snowflake Cortex AI"));

        const livePulseRes = await fetch(`${base}/pulse?mode=live`, { method: "POST" });
        assert.equal(livePulseRes.status, 200);
        const livePulseJson = (await livePulseRes.json()) as {
          mode: string;
          streams: Array<{ stream: string; status: string }>;
        };
        assert.equal(livePulseJson.mode, "live");
        assert.equal(livePulseJson.streams.length, 3);
        assert.equal(livePulseJson.streams[0]?.status, "ran_live");

        const schedRes = await fetch(`${base}/scheduler/run-now?mode=live`, { method: "POST" });
        assert.equal(schedRes.status, 200);

        const backupRes = await fetch(`${base}/db/sqlite/backup/download`);
        assert.equal(backupRes.status, 200);
        assert.equal((backupRes.headers.get("x-export-sha256") ?? "").length, 64);
        const backupBuf = Buffer.from(await backupRes.arrayBuffer());
        assert.equal(backupBuf.subarray(0, 15).toString("utf8"), "SQLite format 3");

        const dumpRes = await fetch(`${base}/db/postgres/dump.sql`);
        assert.equal(dumpRes.status, 200);
        assert.equal((dumpRes.headers.get("x-export-sha256") ?? "").length, 64);
        const dumpText = await dumpRes.text();
        assert.ok(dumpText.includes("CREATE TABLE IF NOT EXISTS ai_systems"));
        assert.ok(dumpText.includes("COMMIT;"));

        const expHist = (await (await fetch(`${base}/exports/history`)).json()) as Array<{ format: string }>;
        assert.ok(expHist.some((e) => e.format === "sqlite_backup"));
        assert.ok(expHist.some((e) => e.format === "postgres_sql"));
      } finally {
        scheduler.stop();
        server.close();
      }
    },
  ],
];

let passed = 0;
for (const [name, fn] of tests) {
  await fn();
  passed += 1;
  console.log(`PASS ${name}`);
}
console.log(`\n${passed}/${tests.length} tests passed.`);
