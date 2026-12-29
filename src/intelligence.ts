import type { AIIncident, VendorProfile } from "./enterprise.js";
import { RiskLevel, SystemStatus, type AISystem } from "./models.js";
import type { PolicyViolation } from "./policies.js";
import { evaluateSystemRisk } from "./riskEngine.js";

export interface MaturityDimension {
  key: string;
  label: string;
  weight_pct: number;
  score: number;
  detail: string;
}

export interface GovernanceMaturityReport {
  overall_score: number;
  tier: "Initial" | "Developing" | "Defined" | "Managed" | "Optimized";
  dimensions: MaturityDimension[];
  methodology: string;
}

export interface GraphNode {
  id: string;
  type: "system" | "vendor" | "model" | "department" | "incident";
  label: string;
  severity?: string;
}

export interface GraphEdge {
  from: string;
  to: string;
  relation: "PROVIDED_BY" | "USES_MODEL" | "OWNED_BY_DEPT" | "AFFECTED_BY";
}

export interface RelationshipGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  summary: {
    systems: number;
    vendors: number;
    models: number;
    departments: number;
    incidents: number;
  };
}

export interface GovernanceInsightAnswer {
  question: string;
  mode: "deterministic_live_query";
  answer: string;
  highlights: string[];
  referenced_system_ids: string[];
  disclaimer: string;
}

function tierFromScore(score: number): GovernanceMaturityReport["tier"] {
  if (score >= 90) return "Optimized";
  if (score >= 75) return "Managed";
  if (score >= 55) return "Defined";
  if (score >= 30) return "Developing";
  return "Initial";
}

export function computeGovernanceMaturity(params: {
  systems: AISystem[];
  vendors: VendorProfile[];
  incidents: AIIncident[];
  violations: PolicyViolation[];
}): GovernanceMaturityReport {
  const { systems, vendors, incidents, violations } = params;
  const total = systems.length;

  const pct = (count: number, denom: number) =>
    denom === 0 ? 100 : Math.round((count / denom) * 100);

  const nonShadow = systems.filter((s) => !s.is_shadow).length;
  const owned = systems.filter((s) => Boolean(s.owner?.trim())).length;
  const classified = systems.filter((s) => s.risk_level !== RiskLevel.UNKNOWN).length;
  const audited = systems.filter((s) => Boolean(s.last_audited)).length;
  const dpaCovered = vendors.filter(
    (v) => v.dpa_status === "signed" || v.dpa_status === "not_required",
  ).length;
  const openSevereIncidents = incidents.filter(
    (i) => i.status !== "resolved" && (i.severity === "critical" || i.severity === "high"),
  ).length;
  const criticalViolations = violations.filter((v) => v.severity === "critical").length;

  const hygieneScore = Math.max(0, 100 - openSevereIncidents * 25 - criticalViolations * 20);

  const dimensions: MaturityDimension[] = [
    {
      key: "shadow_triage",
      label: "Inventory & Shadow Triage",
      weight_pct: 25,
      score: pct(nonShadow, total),
      detail: total ? `${nonShadow}/${total} systems triaged out of shadow state.` : "No systems registered yet.",
    },
    {
      key: "ownership",
      label: "Accountable Ownership",
      weight_pct: 20,
      score: pct(owned, total),
      detail: total ? `${owned}/${total} systems assigned to named owners.` : "No systems registered yet.",
    },
    {
      key: "risk_classification",
      label: "Risk & Audit Coverage",
      weight_pct: 20,
      score: Math.round((pct(classified, total) + pct(audited, total)) / 2),
      detail: total
        ? `${classified}/${total} classified, ${audited}/${total} audited.`
        : "No systems registered yet.",
    },
    {
      key: "vendor_due_diligence",
      label: "Vendor DPA Posture",
      weight_pct: 15,
      score: pct(dpaCovered, vendors.length),
      detail: vendors.length
        ? `${dpaCovered}/${vendors.length} vendors have signed or waived DPAs.`
        : "No vendor profiles recorded.",
    },
    {
      key: "policy_incident_hygiene",
      label: "Policy & Incident Hygiene",
      weight_pct: 20,
      score: hygieneScore,
      detail: `${criticalViolations} critical policy violation(s), ${openSevereIncidents} open high/critical incident(s).`,
    },
  ];

  const overallScore = Math.round(
    dimensions.reduce((sum, d) => sum + (d.score * d.weight_pct) / 100, 0),
  );

  return {
    overall_score: overallScore,
    tier: tierFromScore(overallScore),
    dimensions,
    methodology:
      "Weighted deterministic index derived live from database records. Internal governance benchmark only — not an external certification.",
  };
}

export function buildRelationshipGraph(
  systems: AISystem[],
  incidents: AIIncident[],
): RelationshipGraph {
  const nodesMap = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];

  let vendorCount = 0;
  let modelCount = 0;
  let deptCount = 0;
  let incidentCount = 0;

  const ensureNode = (node: GraphNode) => {
    if (!nodesMap.has(node.id)) {
      nodesMap.set(node.id, node);
      if (node.type === "vendor") vendorCount += 1;
      else if (node.type === "model") modelCount += 1;
      else if (node.type === "department") deptCount += 1;
      else if (node.type === "incident") incidentCount += 1;
    }
  };

  for (const s of systems) {
    const sysId = `sys:${s.id}`;
    ensureNode({
      id: sysId,
      type: "system",
      label: s.name,
      severity: s.is_shadow ? "shadow" : s.risk_level,
    });

    if (s.vendor?.trim()) {
      const vId = `vendor:${s.vendor.trim().toLowerCase()}`;
      ensureNode({ id: vId, type: "vendor", label: s.vendor.trim() });
      edges.push({ from: sysId, to: vId, relation: "PROVIDED_BY" });
    }
    if (s.department?.trim()) {
      const dId = `dept:${s.department.trim().toLowerCase()}`;
      ensureNode({ id: dId, type: "department", label: s.department.trim() });
      edges.push({ from: sysId, to: dId, relation: "OWNED_BY_DEPT" });
    }
    for (const m of s.models_used ?? []) {
      const clean = m.trim();
      if (!clean) continue;
      const mId = `model:${clean.toLowerCase()}`;
      ensureNode({ id: mId, type: "model", label: clean });
      edges.push({ from: sysId, to: mId, relation: "USES_MODEL" });
    }
  }

  for (const inc of incidents) {
    if (inc.status === "resolved") continue;
    const incId = `inc:${inc.id}`;
    ensureNode({
      id: incId,
      type: "incident",
      label: inc.title,
      severity: inc.severity,
    });
    for (const sid of inc.affected_system_ids ?? []) {
      const sysKey = `sys:${sid}`;
      if (nodesMap.has(sysKey)) {
        edges.push({ from: incId, to: sysKey, relation: "AFFECTED_BY" });
      }
    }
  }

  return {
    nodes: Array.from(nodesMap.values()),
    edges,
    summary: {
      systems: systems.length,
      vendors: vendorCount,
      models: modelCount,
      departments: deptCount,
      incidents: incidentCount,
    },
  };
}

export function answerGovernanceQuestion(params: {
  question: string;
  systems: AISystem[];
  vendors: VendorProfile[];
  incidents: AIIncident[];
  violations: PolicyViolation[];
}): GovernanceInsightAnswer {
  const { question, systems, vendors, incidents, violations } = params;
  const q = question.trim().toLowerCase();
  const disclaimer =
    "Deterministic live query over current database records (no generative LLM speculation).";

  if (!q) {
    return {
      question,
      mode: "deterministic_live_query",
      answer: "Ask about shadow AI, missing owners, high-risk systems, vendor DPAs, open incidents, policy violations, or audit readiness.",
      highlights: [],
      referenced_system_ids: [],
      disclaimer,
    };
  }

  if (/\bdpa\b|\bvendor\b|\bthird[- ]party\b/.test(q)) {
    const missing = vendors.filter((v) => v.dpa_status === "missing" || v.dpa_status === "pending");
    const approved = vendors.filter((v) => v.approval_status === "approved");
    return {
      question,
      mode: "deterministic_live_query",
      answer: `${missing.length} of ${vendors.length} vendor profile(s) have a missing or pending DPA; ${approved.length} vendor(s) are approved.`,
      highlights: missing.map((v) => `${v.name}: DPA=${v.dpa_status}, approval=${v.approval_status}, opt-out=${v.training_opt_out}`),
      referenced_system_ids: [],
      disclaimer,
    };
  }

  if (/\bpolicy\b|\bviolation\b|\brule\b/.test(q)) {
    const top = violations.slice(0, 5);
    return {
      question,
      mode: "deterministic_live_query",
      answer: `${violations.length} active governance policy violation(s) detected across ${systems.length} AI system(s).`,
      highlights: top.map((v) => `${v.policy_code} (${v.severity}): ${v.policy_title} — ${v.count} system(s)`),
      referenced_system_ids: Array.from(new Set(top.flatMap((v) => v.affected_system_ids))),
      disclaimer,
    };
  }

  if (/\bincident\b|\bthreat\b|\bbreach\b|\balert\b/.test(q)) {
    const open = incidents.filter((i) => i.status !== "resolved");
    return {
      question,
      mode: "deterministic_live_query",
      answer: `${open.length} open AI incident(s) recorded (${incidents.length} total).`,
      highlights: open.map((i) => `[${i.severity}] ${i.title} — ${i.status}`),
      referenced_system_ids: Array.from(new Set(open.flatMap((i) => i.affected_system_ids))),
      disclaimer,
    };
  }

  if (/\bowner\b|\bunassigned\b|\bwho owns\b/.test(q)) {
    const missing = systems.filter((s) => !s.owner?.trim());
    return {
      question,
      mode: "deterministic_live_query",
      answer: `${missing.length} of ${systems.length} AI system(s) are currently missing an assigned owner.`,
      highlights: missing.slice(0, 8).map((s) => `${s.name} (${s.discovery_source}, risk=${s.risk_level})`),
      referenced_system_ids: missing.map((s) => s.id),
      disclaimer,
    };
  }

  if (/\bhigh[- ]risk\b|\bpriority\b|\briskiest\b|\bp0\b|\bshadow\b/.test(q)) {
    const ranked = systems
      .map((s) => ({ s, a: evaluateSystemRisk(s) }))
      .sort((x, y) => y.a.score - x.a.score)
      .slice(0, 5);
    const shadows = systems.filter((s) => s.is_shadow).length;
    return {
      question,
      mode: "deterministic_live_query",
      answer: `${shadows} unresolved shadow system(s) exist. Top ${ranked.length} systems ranked by automated risk score:`,
      highlights: ranked.map(
        ({ s, a }) => `${s.name}: score ${a.score}/100 (${a.review_priority}, human=${s.risk_level}, shadow=${s.is_shadow})`,
      ),
      referenced_system_ids: ranked.map(({ s }) => s.id),
      disclaimer,
    };
  }

  // Default executive audit-readiness summary
  const maturity = computeGovernanceMaturity({ systems, vendors, incidents, violations });
  const approved = systems.filter((s) => s.status === SystemStatus.APPROVED).length;
  const shadow = systems.filter((s) => s.is_shadow).length;
  return {
    question,
    mode: "deterministic_live_query",
    answer: `Register holds ${systems.length} AI system(s) (${approved} approved, ${shadow} shadow). Governance Maturity Score is ${maturity.overall_score}/100 (${maturity.tier}).`,
    highlights: [
      `Active policy violations: ${violations.length}`,
      `Open AI incidents: ${incidents.filter((i) => i.status !== "resolved").length}`,
      `Vendors missing DPA: ${vendors.filter((v) => v.dpa_status === "missing").length}`,
      ...maturity.dimensions.slice(0, 2).map((d) => `${d.label}: ${d.score}/100`),
    ],
    referenced_system_ids: [],
    disclaimer,
  };
}
