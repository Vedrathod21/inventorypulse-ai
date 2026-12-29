import ExcelJS from "exceljs";
import type { AISystem } from "./models.js";
import { evaluateSystemRisk } from "./riskEngine.js";
import type { AIIncident, ComplianceFrameworkEvaluation, VendorProfile } from "./enterprise.js";
import type { PolicyViolation } from "./policies.js";
import type { GovernanceMaturityReport } from "./intelligence.js";

function safeCell(value: unknown): string | number | boolean {
  if (typeof value === "number" || typeof value === "boolean") return value;
  const str = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function styleHeader(sheet: ExcelJS.Worksheet): void {
  const row = sheet.getRow(1);
  row.font = { bold: true, color: { argb: "FFFFFFFF" } };
  row.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF1D3557" },
  };
  row.alignment = { vertical: "middle" };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
}

export interface ExecutiveReportPayload {
  report_version: string;
  generated_at: string;
  organization: string;
  environment: string;
  ai_officer_contact: string | null;
  disclaimer: string;
  kpis: {
    total_systems: number;
    shadow_ai_count: number;
    shadow_ai_pct: number;
    approved_systems: number;
    high_or_unacceptable_risk: number;
    embedded_saas_systems: number;
    unclassified_systems: number;
    vendor_count: number;
    open_incidents: number;
    active_policy_violations: number;
    evidence_attachments_count: number;
    questionnaire_responses_count: number;
  };
  maturity: {
    overall_score: number;
    tier: string;
    dimensions: Array<{ name: string; score: number }>;
  };
  frameworks: Array<{
    id: string;
    name: string;
    version: string;
    readiness_pct: number;
    passed_controls: number;
    total_controls: number;
  }>;
  top_risk_systems: Array<{
    id: string;
    name: string;
    owner: string | null;
    department: string | null;
    is_shadow: boolean;
    human_risk_level: string;
    automated_score: number;
    recommended_level: string;
  }>;
  recommendations: string[];
}

export function buildExecutiveReport(input: {
  organization_name: string;
  environment_label: string;
  ai_officer_contact: string | null;
  systems: AISystem[];
  vendors: VendorProfile[];
  incidents: AIIncident[];
  frameworks: ComplianceFrameworkEvaluation[];
  violations: PolicyViolation[];
  maturity: GovernanceMaturityReport;
  evidenceCount: number;
  questionnaireCount: number;
}): ExecutiveReportPayload {
  const total = input.systems.length;
  const shadow = input.systems.filter((s) => s.is_shadow).length;
  const approved = input.systems.filter((s) => s.status === "approved").length;
  const highRisk = input.systems.filter(
    (s) => s.risk_level === "high" || s.risk_level === "unacceptable",
  ).length;
  const embedded = input.systems.filter((s) => s.is_embedded).length;
  const unclassified = input.systems.filter((s) => s.risk_level === "unknown").length;
  const openIncidents = input.incidents.filter((i) => i.status !== "resolved").length;

  const topRisk = input.systems
    .map((s) => {
      const a = evaluateSystemRisk(s);
      return {
        id: s.id,
        name: s.name,
        owner: s.owner,
        department: s.department,
        is_shadow: s.is_shadow,
        human_risk_level: s.risk_level,
        automated_score: a.score,
        recommended_level: a.recommended_level,
      };
    })
    .sort((a, b) => b.automated_score - a.automated_score)
    .slice(0, 10);

  const recommendations: string[] = [];
  if (shadow > 0) {
    recommendations.push(`Triage and assign owners to ${shadow} Shadow AI system(s) to clear unregistered exposure.`);
  }
  if (unclassified > 0) {
    recommendations.push(`Complete human-reviewed risk classification for ${unclassified} unclassified system(s).`);
  }
  if (input.violations.length > 0) {
    recommendations.push(`Remediate ${input.violations.length} active governance policy violation(s).`);
  }
  if (openIncidents > 0) {
    recommendations.push(`Close or mitigate ${openIncidents} open AI security/governance incident(s).`);
  }
  if (input.evidenceCount === 0) {
    recommendations.push("Attach verifiable evidence documents or tickets to critical and high-risk AI systems.");
  }
  if (recommendations.length === 0) {
    recommendations.push("Maintain recurring discovery scans and quarterly compliance reviews to preserve readiness.");
  }

  return {
    report_version: "2.5.0",
    generated_at: new Date().toISOString(),
    organization: input.organization_name,
    environment: input.environment_label,
    ai_officer_contact: input.ai_officer_contact,
    disclaimer:
      "Generated deterministically from live InventoryPulse AI records. Supports internal governance preparation and does not constitute legal certification.",
    kpis: {
      total_systems: total,
      shadow_ai_count: shadow,
      shadow_ai_pct: total > 0 ? Math.round((shadow / total) * 100) : 0,
      approved_systems: approved,
      high_or_unacceptable_risk: highRisk,
      embedded_saas_systems: embedded,
      unclassified_systems: unclassified,
      vendor_count: input.vendors.length,
      open_incidents: openIncidents,
      active_policy_violations: input.violations.length,
      evidence_attachments_count: input.evidenceCount,
      questionnaire_responses_count: input.questionnaireCount,
    },
    maturity: {
      overall_score: input.maturity.overall_score,
      tier: input.maturity.tier,
      dimensions: input.maturity.dimensions.map((d) => ({ name: d.label, score: d.score })),
    },
    frameworks: input.frameworks.map((f) => ({
      id: f.id,
      name: f.name,
      version: f.version,
      readiness_pct: f.readiness_pct,
      passed_controls: f.controls.filter((c) => c.status === "pass").length,
      total_controls: f.controls.length,
    })),
    top_risk_systems: topRisk,
    recommendations,
  };
}

export async function buildExcelAuditWorkbook(input: {
  executive: ExecutiveReportPayload;
  systems: AISystem[];
  frameworks: ComplianceFrameworkEvaluation[];
  vendors: VendorProfile[];
  incidents: AIIncident[];
  questionnaires: Array<{
    framework_id: string;
    question_id: string;
    question_text: string;
    response: string;
    owner: string | null;
    evidence_note: string | null;
    updated_by: string;
    updated_at: string;
  }>;
  evidence: Array<{
    entity_type: string;
    entity_id: string;
    title: string;
    reference_type: string;
    reference_value: string;
    notes: string | null;
    added_by: string;
    created_at: string;
  }>;
}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "InventoryPulse AI — Cloud Dynasty";
  wb.created = new Date();

  // 1. Executive Summary
  const execSheet = wb.addWorksheet("Executive Summary");
  execSheet.columns = [
    { header: "Metric", key: "metric", width: 36 },
    { header: "Value", key: "value", width: 28 },
  ];
  execSheet.addRow({ metric: "Organization", value: safeCell(input.executive.organization) });
  execSheet.addRow({ metric: "Report Version", value: safeCell(input.executive.report_version) });
  execSheet.addRow({ metric: "Generated At (UTC)", value: safeCell(input.executive.generated_at) });
  execSheet.addRow({ metric: "Environment", value: safeCell(input.executive.environment) });
  execSheet.addRow({ metric: "Total AI Systems", value: input.executive.kpis.total_systems });
  execSheet.addRow({ metric: "Shadow AI Systems", value: input.executive.kpis.shadow_ai_count });
  execSheet.addRow({ metric: "Shadow AI Share (%)", value: input.executive.kpis.shadow_ai_pct });
  execSheet.addRow({ metric: "Approved Systems", value: input.executive.kpis.approved_systems });
  execSheet.addRow({ metric: "High / Unacceptable Risk", value: input.executive.kpis.high_or_unacceptable_risk });
  execSheet.addRow({ metric: "Embedded SaaS AI Systems", value: input.executive.kpis.embedded_saas_systems });
  execSheet.addRow({ metric: "Unclassified Systems", value: input.executive.kpis.unclassified_systems });
  execSheet.addRow({ metric: "Governance Maturity Score", value: `${input.executive.maturity.overall_score}/100 (${input.executive.maturity.tier})` });
  execSheet.addRow({ metric: "Active Policy Violations", value: input.executive.kpis.active_policy_violations });
  execSheet.addRow({ metric: "Open Incidents", value: input.executive.kpis.open_incidents });
  execSheet.addRow({ metric: "Evidence Attachments", value: input.executive.kpis.evidence_attachments_count });
  execSheet.addRow({ metric: "Questionnaire Responses", value: input.executive.kpis.questionnaire_responses_count });
  styleHeader(execSheet);

  // 2. AI Systems Register
  const sysSheet = wb.addWorksheet("AI Systems");
  sysSheet.columns = [
    { header: "ID", key: "id", width: 38 },
    { header: "Name", key: "name", width: 28 },
    { header: "Owner", key: "owner", width: 20 },
    { header: "Department", key: "department", width: 18 },
    { header: "Vendor", key: "vendor", width: 18 },
    { header: "Source", key: "source", width: 18 },
    { header: "Status", key: "status", width: 15 },
    { header: "Shadow AI", key: "shadow", width: 12 },
    { header: "Embedded", key: "embedded", width: 12 },
    { header: "Human Risk", key: "risk", width: 14 },
    { header: "Auto Risk Score", key: "score", width: 16 },
    { header: "Recommended Risk", key: "rec", width: 18 },
    { header: "EU AI Act Category", key: "eu", width: 24 },
    { header: "Models", key: "models", width: 24 },
    { header: "Last Audited", key: "audited", width: 22 },
  ];
  for (const s of input.systems) {
    const assess = evaluateSystemRisk(s);
    sysSheet.addRow({
      id: safeCell(s.id),
      name: safeCell(s.name),
      owner: safeCell(s.owner ?? ""),
      department: safeCell(s.department ?? ""),
      vendor: safeCell(s.vendor ?? ""),
      source: safeCell(s.discovery_source),
      status: safeCell(s.status),
      shadow: s.is_shadow ? "Yes" : "No",
      embedded: s.is_embedded ? "Yes" : "No",
      risk: safeCell(s.risk_level),
      score: assess.score,
      rec: safeCell(assess.recommended_level),
      eu: safeCell(s.eu_ai_act_category ?? ""),
      models: safeCell((s.models_used ?? []).join(", ")),
      audited: safeCell(s.last_audited ?? ""),
    });
  }
  styleHeader(sysSheet);

  // 3. Compliance Readiness
  const fwSheet = wb.addWorksheet("Compliance Readiness");
  fwSheet.columns = [
    { header: "Framework", key: "name", width: 26 },
    { header: "Version", key: "version", width: 12 },
    { header: "Readiness (%)", key: "pct", width: 15 },
    { header: "Control Ref", key: "ref", width: 16 },
    { header: "Control Title", key: "title", width: 32 },
    { header: "Status", key: "status", width: 16 },
    { header: "Passed / Total", key: "ratio", width: 16 },
  ];
  for (const f of input.frameworks) {
    for (const c of f.controls) {
      fwSheet.addRow({
        name: safeCell(f.name),
        version: safeCell(f.version),
        pct: f.readiness_pct,
        ref: safeCell(c.reference),
        title: safeCell(c.title),
        status: safeCell(c.status),
        ratio: `${c.passed_count}/${c.total_count}`,
      });
    }
  }
  styleHeader(fwSheet);

  // 4. Vendors
  const venSheet = wb.addWorksheet("Vendors");
  venSheet.columns = [
    { header: "Vendor Name", key: "name", width: 26 },
    { header: "Provider Type", key: "type", width: 20 },
    { header: "Approval Status", key: "approval", width: 16 },
    { header: "Risk Tier", key: "risk", width: 14 },
    { header: "DPA Signed", key: "dpa", width: 12 },
    { header: "Review Date", key: "review", width: 16 },
  ];
  for (const v of input.vendors) {
    venSheet.addRow({
      name: safeCell(v.name),
      type: safeCell(v.ai_provider_type),
      approval: safeCell(v.approval_status),
      risk: safeCell(v.risk_tier),
      dpa: safeCell(v.dpa_status),
      review: safeCell(v.next_review_due ?? v.last_reviewed ?? ""),
    });
  }
  styleHeader(venSheet);

  // 5. Incidents
  const incSheet = wb.addWorksheet("Incidents");
  incSheet.columns = [
    { header: "Title", key: "title", width: 32 },
    { header: "Category", key: "category", width: 18 },
    { header: "Severity", key: "severity", width: 12 },
    { header: "Status", key: "status", width: 14 },
    { header: "Reporter", key: "reporter", width: 18 },
    { header: "Updated At", key: "updated", width: 22 },
  ];
  for (const inc of input.incidents) {
    incSheet.addRow({
      title: safeCell(inc.title),
      category: safeCell(inc.category),
      severity: safeCell(inc.severity),
      status: safeCell(inc.status),
      reporter: safeCell(inc.reporter),
      updated: safeCell(inc.updated_at),
    });
  }
  styleHeader(incSheet);

  // 6. Questionnaires & Evidence
  const qSheet = wb.addWorksheet("Questionnaires");
  qSheet.columns = [
    { header: "Framework", key: "fw", width: 18 },
    { header: "Question ID", key: "qid", width: 16 },
    { header: "Question", key: "q", width: 42 },
    { header: "Response", key: "resp", width: 12 },
    { header: "Owner", key: "owner", width: 18 },
    { header: "Evidence Note", key: "note", width: 30 },
    { header: "Updated At", key: "at", width: 22 },
  ];
  for (const q of input.questionnaires) {
    qSheet.addRow({
      fw: safeCell(q.framework_id),
      qid: safeCell(q.question_id),
      q: safeCell(q.question_text),
      resp: safeCell(q.response),
      owner: safeCell(q.owner ?? ""),
      note: safeCell(q.evidence_note ?? ""),
      at: safeCell(q.updated_at),
    });
  }
  styleHeader(qSheet);

  const evSheet = wb.addWorksheet("Evidence Attachments");
  evSheet.columns = [
    { header: "Entity Type", key: "et", width: 14 },
    { header: "Entity ID", key: "eid", width: 38 },
    { header: "Title", key: "title", width: 28 },
    { header: "Reference Type", key: "rt", width: 16 },
    { header: "Reference Value", key: "rv", width: 38 },
    { header: "Added By", key: "by", width: 18 },
    { header: "Created At", key: "at", width: 22 },
  ];
  for (const ev of input.evidence) {
    evSheet.addRow({
      et: safeCell(ev.entity_type),
      eid: safeCell(ev.entity_id),
      title: safeCell(ev.title),
      rt: safeCell(ev.reference_type),
      rv: safeCell(ev.reference_value),
      by: safeCell(ev.added_by),
      at: safeCell(ev.created_at),
    });
  }
  styleHeader(evSheet);

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
