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

const tests: Array<[string, () => void]> = [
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
];

let passed = 0;
for (const [name, fn] of tests) {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}
console.log(`\n${passed}/${tests.length} tests passed.`);
