import { RiskLevel, type AISystem } from "./models.js";

export type ReviewPriority = "P0" | "P1" | "P2" | "P3";

export interface RiskFactor {
  id: string;
  label: string;
  points: number;
  detail: string;
}

export interface RiskAssessment {
  system_id: string;
  system_name: string;
  source: "automated_rule_engine";
  score: number;
  recommended_level: RiskLevel;
  current_human_level: RiskLevel;
  aligned_with_human: boolean;
  review_priority: ReviewPriority;
  factors: RiskFactor[];
  recommended_mitigations: string[];
  disclaimer: string;
  assessed_at: string;
}

const HIGH_RISK_KEYWORDS = [
  "resume",
  "ranker",
  "candidate",
  "hiring",
  "recruit",
  "credit",
  "scoring",
  "loan",
  "medical",
  "diagnosis",
  "biometric",
  "surveillance",
  "fraud decision",
  "hr ",
];

const SENSITIVE_DATA_KEYWORDS = [
  "pii",
  "personal",
  "customer",
  "crm",
  "health",
  "medical",
  "biometric",
  "financial",
  "payroll",
  "candidate",
  "employee",
  "contract",
  "source_code",
];

function collectText(system: AISystem): string {
  return [
    system.name,
    system.description,
    system.purpose,
    system.department,
    system.eu_ai_act_category,
    ...system.tags,
    ...system.evidence,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

export function evaluateSystemRisk(system: AISystem): RiskAssessment {
  const factors: RiskFactor[] = [];
  const mitigations: string[] = [];
  const text = collectText(system);
  const dataText = (system.data_categories ?? []).join(" ").toLowerCase();

  let score = 10;

  if (system.is_shadow) {
    score += 28;
    factors.push({
      id: "shadow_usage",
      label: "Unregistered Shadow AI",
      points: 28,
      detail: "System operates outside approved governance registration.",
    });
    mitigations.push("Complete formal registration, assign an accountable owner, and perform initial review.");
  }

  if (!system.owner) {
    score += 18;
    factors.push({
      id: "missing_owner",
      label: "Missing Accountable Owner",
      points: 18,
      detail: "No team or individual is assigned responsibility for risk and incidents.",
    });
    mitigations.push("Assign an accountable business and technical owner.");
  }

  if (HIGH_RISK_KEYWORDS.some((kw) => text.includes(kw))) {
    score += 34;
    factors.push({
      id: "high_risk_domain",
      label: "Potentially High-Risk Use Case",
      points: 34,
      detail:
        "Purpose or code signals reference regulated domains such as hiring, scoring, or critical decisioning.",
    });
    mitigations.push(
      "Conduct human-led EU AI Act Annex III applicability review and document human oversight controls.",
    );
  }

  const matchedData = SENSITIVE_DATA_KEYWORDS.filter(
    (kw) => dataText.includes(kw) || text.includes(kw),
  );
  if (matchedData.length > 0) {
    const pts = Math.min(20, 8 + matchedData.length * 4);
    score += pts;
    factors.push({
      id: "sensitive_data",
      label: "Sensitive or Regulated Data Exposure",
      points: pts,
      detail: `Detected sensitive data indicators: ${Array.from(new Set(matchedData)).slice(0, 4).join(", ")}.`,
    });
    mitigations.push("Verify vendor data-processing terms (DPA), retention limits, and opt-out from model training.");
  }

  if (system.is_embedded) {
    score += 8;
    factors.push({
      id: "embedded_vendor_ai",
      label: "Embedded SaaS AI Dependency",
      points: 8,
      detail: "AI capabilities ship inside a third-party SaaS vendor platform.",
    });
    mitigations.push("Link to a Vendor Risk profile and confirm contractual AI security assurances.");
  }

  const hasExternalEndpoint = system.endpoints.some(
    (ep) => !ep.includes(".internal.") && !ep.includes("localhost"),
  );
  if (hasExternalEndpoint) {
    score += 10;
    factors.push({
      id: "external_api_endpoint",
      label: "External Model API Endpoint",
      points: 10,
      detail: `Outbound calls detected to external endpoint(s): ${system.endpoints.slice(0, 2).join(", ")}.`,
    });
    mitigations.push("Route outbound traffic through an approved AI gateway with DLP and logging.");
  }

  if (!system.last_audited) {
    score += 10;
    factors.push({
      id: "never_audited",
      label: "No Recorded Governance Audit",
      points: 10,
      detail: "System has not yet completed a recorded human governance review.",
    });
    mitigations.push("Schedule and record a formal governance audit with evidence attached.");
  }

  if (system.risk_level === RiskLevel.UNKNOWN) {
    score += 10;
    factors.push({
      id: "unclassified_risk",
      label: "Unclassified Risk Level",
      points: 10,
      detail: "No human-approved risk classification has been assigned yet.",
    });
    mitigations.push("Assign a human-reviewed EU AI Act risk classification.");
  }

  if ((system.risk_level === RiskLevel.HIGH || system.risk_level === RiskLevel.UNACCEPTABLE) && !system.compliance_notes) {
    score += 12;
    factors.push({
      id: "missing_high_risk_docs",
      label: "Missing High-Risk Documentation",
      points: 12,
      detail: "High-risk classification lacks compliance, oversight, or DPIA notes.",
    });
    mitigations.push("Document conformity, transparency, and human-oversight controls in compliance notes.");
  }

  const boundedScore = Math.min(100, Math.max(0, score));

  let recommendedLevel = RiskLevel.MINIMAL;
  if (boundedScore >= 85) recommendedLevel = RiskLevel.HIGH;
  else if (boundedScore >= 60) recommendedLevel = RiskLevel.HIGH;
  else if (boundedScore >= 30) recommendedLevel = RiskLevel.LIMITED;

  let priority: ReviewPriority = "P3";
  if (boundedScore >= 75 || system.risk_level === RiskLevel.UNACCEPTABLE) priority = "P0";
  else if (boundedScore >= 55 || system.is_shadow) priority = "P1";
  else if (boundedScore >= 30 || !system.last_audited) priority = "P2";

  if (mitigations.length === 0) {
    mitigations.push("Maintain periodic review cadence and monitor for model or vendor updates.");
  }

  return {
    system_id: system.id,
    system_name: system.name,
    source: "automated_rule_engine",
    score: boundedScore,
    recommended_level: recommendedLevel,
    current_human_level: system.risk_level,
    aligned_with_human: system.risk_level === recommendedLevel,
    review_priority: priority,
    factors,
    recommended_mitigations: Array.from(new Set(mitigations)),
    disclaimer:
      "Automated rule-based risk assessment to prioritize human review. Not legal advice or an official regulatory determination.",
    assessed_at: new Date().toISOString(),
  };
}
