import { randomUUID } from "node:crypto";
import type { InventoryDatabase } from "./db/database.js";
import type { VendorProfile } from "./enterprise.js";
import { utcNowIso, type AISystem, RiskLevel } from "./models.js";

export type PolicyRuleType =
  | "require_owner"
  | "no_shadow_ai"
  | "require_risk_classification"
  | "high_risk_docs"
  | "embedded_vendor_dpa"
  | "audit_freshness";

export const VALID_POLICY_RULES: readonly PolicyRuleType[] = [
  "require_owner",
  "no_shadow_ai",
  "require_risk_classification",
  "high_risk_docs",
  "embedded_vendor_dpa",
  "audit_freshness",
];

export type PolicySeverity = "critical" | "high" | "medium" | "low";

export interface GovernancePolicy {
  id: string;
  code: string;
  title: string;
  description: string;
  rule_type: PolicyRuleType;
  severity: PolicySeverity;
  enabled: boolean;
  threshold_days: number | null;
  updated_at: string;
}

export interface PolicyViolation {
  policy_id: string;
  policy_code: string;
  policy_title: string;
  severity: PolicySeverity;
  rule_type: PolicyRuleType;
  affected_system_ids: string[];
  affected_system_names: string[];
  count: number;
  remediation_hint: string;
}

const DEFAULT_POLICIES: Array<Omit<GovernancePolicy, "id" | "updated_at">> = [
  {
    code: "POL-001",
    title: "Accountable Owner Required",
    description: "Every registered or discovered AI system must have an assigned business or technical owner.",
    rule_type: "require_owner",
    severity: "high",
    enabled: true,
    threshold_days: null,
  },
  {
    code: "POL-002",
    title: "No Unresolved Shadow AI",
    description: "Active shadow AI systems must be triaged, audited, and moved into a governed lifecycle status.",
    rule_type: "no_shadow_ai",
    severity: "critical",
    enabled: true,
    threshold_days: null,
  },
  {
    code: "POL-003",
    title: "Risk Classification Mandatory",
    description: "AI systems may not remain in 'unknown' risk tier after initial discovery.",
    rule_type: "require_risk_classification",
    severity: "high",
    enabled: true,
    threshold_days: null,
  },
  {
    code: "POL-004",
    title: "High-Risk Oversight Documentation",
    description: "High or unacceptable risk AI systems must document compliance and human oversight notes.",
    rule_type: "high_risk_docs",
    severity: "critical",
    enabled: true,
    threshold_days: null,
  },
  {
    code: "POL-005",
    title: "Embedded SaaS Vendor DPA Verification",
    description: "Third-party embedded SaaS AI tools must map to a vendor profile with a signed or waived DPA.",
    rule_type: "embedded_vendor_dpa",
    severity: "medium",
    enabled: true,
    threshold_days: null,
  },
  {
    code: "POL-006",
    title: "Periodic Governance Audit Cadence",
    description: "Active AI systems must have a recorded audit timestamp within the configured review window.",
    rule_type: "audit_freshness",
    severity: "medium",
    enabled: true,
    threshold_days: 90,
  },
];

export class PolicyEngine {
  readonly db: InventoryDatabase;

  constructor(db: InventoryDatabase) {
    this.db = db;
    this.seedDefaults();
  }

  seedDefaults(): void {
    const row = this.db.sqlite
      .prepare("SELECT COUNT(*) AS cnt FROM governance_policies")
      .get() as { cnt: number };
    if (Number(row?.cnt ?? 0) > 0) return;

    const now = utcNowIso();
    const stmt = this.db.sqlite.prepare(
      `INSERT INTO governance_policies (id, code, title, description, rule_type, severity, enabled, threshold_days, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const p of DEFAULT_POLICIES) {
      stmt.run(
        randomUUID(),
        p.code,
        p.title,
        p.description,
        p.rule_type,
        p.severity,
        p.enabled ? 1 : 0,
        p.threshold_days,
        now,
      );
    }
  }

  listPolicies(): GovernancePolicy[] {
    const rows = this.db.sqlite
      .prepare(
        `SELECT id, code, title, description, rule_type, severity, enabled, threshold_days, updated_at
         FROM governance_policies ORDER BY code ASC`,
      )
      .all() as Array<{
      id: string;
      code: string;
      title: string;
      description: string;
      rule_type: PolicyRuleType;
      severity: PolicySeverity;
      enabled: number;
      threshold_days: number | null;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      ...r,
      enabled: r.enabled === 1,
    }));
  }

  createPolicy(input: {
    code: string;
    title: string;
    description: string;
    rule_type: PolicyRuleType;
    severity: PolicySeverity;
    enabled?: boolean;
    threshold_days?: number | null;
  }): GovernancePolicy {
    const now = utcNowIso();
    const record: GovernancePolicy = {
      id: randomUUID(),
      code: input.code.trim().toUpperCase(),
      title: input.title.trim(),
      description: input.description.trim(),
      rule_type: input.rule_type,
      severity: input.severity,
      enabled: input.enabled ?? true,
      threshold_days: input.threshold_days ?? (input.rule_type === "audit_freshness" ? 90 : null),
      updated_at: now,
    };

    this.db.sqlite
      .prepare(
        `INSERT INTO governance_policies (id, code, title, description, rule_type, severity, enabled, threshold_days, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.code,
        record.title,
        record.description,
        record.rule_type,
        record.severity,
        record.enabled ? 1 : 0,
        record.threshold_days,
        record.updated_at,
      );
    return record;
  }

  updatePolicy(
    id: string,
    patch: Partial<Pick<GovernancePolicy, "title" | "description" | "severity" | "enabled" | "threshold_days">>,
  ): GovernancePolicy | null {
    const existing = this.listPolicies().find((p) => p.id === id);
    if (!existing) return null;

    const updated: GovernancePolicy = {
      ...existing,
      title: patch.title?.trim() || existing.title,
      description: patch.description?.trim() || existing.description,
      severity: patch.severity ?? existing.severity,
      enabled: patch.enabled !== undefined ? patch.enabled : existing.enabled,
      threshold_days:
        patch.threshold_days !== undefined ? patch.threshold_days : existing.threshold_days,
      updated_at: utcNowIso(),
    };

    this.db.sqlite
      .prepare(
        `UPDATE governance_policies
         SET title = ?, description = ?, severity = ?, enabled = ?, threshold_days = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        updated.title,
        updated.description,
        updated.severity,
        updated.enabled ? 1 : 0,
        updated.threshold_days,
        updated.updated_at,
        id,
      );
    return updated;
  }

  deletePolicy(id: string): boolean {
    const result = this.db.sqlite
      .prepare("DELETE FROM governance_policies WHERE id = ?")
      .run(id);
    return Number(result.changes) > 0;
  }

  evaluateViolations(systems: AISystem[], vendors: VendorProfile[]): PolicyViolation[] {
    const violations: PolicyViolation[] = [];
    const nowMs = Date.now();

    for (const p of this.listPolicies()) {
      if (!p.enabled) continue;
      let failing: AISystem[] = [];
      let hint = "Review and remediate affected systems in the AI System Register.";

      if (p.rule_type === "require_owner") {
        failing = systems.filter((s) => !s.owner?.trim());
        hint = "Assign an accountable owner or team via system drawer or bulk owner update.";
      } else if (p.rule_type === "no_shadow_ai") {
        failing = systems.filter((s) => s.is_shadow);
        hint = "Audit each shadow system or record a governance decision to approve/restrict it.";
      } else if (p.rule_type === "require_risk_classification") {
        failing = systems.filter((s) => s.risk_level === RiskLevel.UNKNOWN);
        hint = "Review automated Risk Intelligence score and assign a human-approved risk tier.";
      } else if (p.rule_type === "high_risk_docs") {
        failing = systems.filter(
          (s) =>
            (s.risk_level === RiskLevel.HIGH || s.risk_level === RiskLevel.UNACCEPTABLE) &&
            !s.compliance_notes?.trim(),
        );
        hint = "Add documented oversight, testing, and mitigation notes for high-risk systems.";
      } else if (p.rule_type === "embedded_vendor_dpa") {
        failing = systems.filter((s) => {
          if (!s.is_embedded) return false;
          const v = vendors.find((vp) => vp.name.toLowerCase() === (s.vendor || "").toLowerCase());
          return !v || (v.dpa_status !== "signed" && v.dpa_status !== "not_required");
        });
        hint = "Complete vendor profile and verify signed DPA in Vendors & Incidents.";
      } else if (p.rule_type === "audit_freshness") {
        const days = Math.max(1, p.threshold_days ?? 90);
        const cutoffMs = nowMs - days * 86_400_000;
        failing = systems.filter((s) => {
          if (!s.last_audited) return true;
          const auditedMs = Date.parse(s.last_audited);
          return Number.isNaN(auditedMs) || auditedMs < cutoffMs;
        });
        hint = `Record a governance audit for systems unaudited for over ${days} day(s).`;
      }

      if (failing.length > 0) {
        violations.push({
          policy_id: p.id,
          policy_code: p.code,
          policy_title: p.title,
          severity: p.severity,
          rule_type: p.rule_type,
          affected_system_ids: failing.map((s) => s.id),
          affected_system_names: failing.map((s) => s.name),
          count: failing.length,
          remediation_hint: hint,
        });
      }
    }

    const sevRank: Record<PolicySeverity, number> = {
      critical: 4,
      high: 3,
      medium: 2,
      low: 1,
    };
    return violations.sort((a, b) => sevRank[b.severity] - sevRank[a.severity] || b.count - a.count);
  }
}
