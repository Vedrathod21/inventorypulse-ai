import { randomUUID } from "node:crypto";
import { InventoryDatabase } from "./db/database.js";
import { utcNowIso, type AISystem, RiskLevel, SystemStatus } from "./models.js";
import { evaluateSystemRisk, type RiskAssessment } from "./riskEngine.js";

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  entity_type: "system" | "governance" | "vendor" | "incident" | "discovery" | "export" | "import";
  entity_id: string | null;
  entity_name: string | null;
  summary: string;
}

export interface GovernanceDecision {
  id: string;
  system_id: string;
  system_name: string;
  decision: "approve" | "reject" | "request_changes" | "exception_granted";
  reviewer: string;
  rationale: string;
  review_due: string | null;
  decided_at: string;
}

export interface VendorProfile {
  id: string;
  name: string;
  ai_provider_type: string;
  approval_status: "approved" | "under_review" | "restricted" | "unreviewed";
  risk_tier: "low" | "medium" | "high" | "unknown";
  dpa_status: "signed" | "pending" | "missing" | "not_required";
  training_opt_out: "confirmed" | "unknown" | "not_available";
  security_notes: string | null;
  last_reviewed: string | null;
  next_review_due: string | null;
  updated_at: string;
}

export interface IncidentTimelineEvent {
  timestamp: string;
  actor: string;
  note: string;
}

export interface AIIncident {
  id: string;
  title: string;
  category: "data_exposure" | "shadow_api" | "policy_violation" | "hallucination_bias" | "security_prompt" | "vendor_outage" | "other";
  severity: "critical" | "high" | "medium" | "low";
  status: "open" | "investigating" | "mitigated" | "resolved";
  affected_system_ids: string[];
  affected_system_names: string[];
  source: "manual_registration";
  description: string;
  remediation_plan: string | null;
  reporter: string;
  created_at: string;
  updated_at: string;
  timeline: IncidentTimelineEvent[];
}

export interface ComplianceControlResult {
  id: string;
  reference: string;
  title: string;
  description: string;
  passed_count: number;
  total_count: number;
  status: "pass" | "gap" | "not_applicable";
  affected_system_ids: string[];
}

export interface ComplianceFrameworkEvaluation {
  id: string;
  name: string;
  version: string;
  disclaimer: string;
  readiness_pct: number;
  controls: ComplianceControlResult[];
}

export interface ConnectorStatus {
  id: string;
  name: string;
  category: "code" | "saas" | "telemetry" | "cloud";
  mode: "simulated" | "live_unconfigured" | "live_ready";
  description: string;
  required_env: string[];
  last_run_at: string | null;
  setup_hint: string;
}

export interface NaturalQueryResult {
  raw_query: string;
  applied_filters: string[];
  matches: AISystem[];
}

export function sanitizeCsvCell(value: unknown): string {
  let str = value === null || value === undefined ? "" : String(value);
  // Mitigate spreadsheet formula injection when opened in Excel/Sheets
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildComplianceEvaluations(
  systems: AISystem[],
  vendors: VendorProfile[],
  incidents: AIIncident[],
): ComplianceFrameworkEvaluation[] {
  const total = systems.length;
  const missingOwner = systems.filter((s) => !s.owner);
  const unknownRisk = systems.filter((s) => s.risk_level === RiskLevel.UNKNOWN);
  const shadowSystems = systems.filter((s) => s.is_shadow);
  const neverAudited = systems.filter((s) => !s.last_audited);
  const embeddedSystems = systems.filter((s) => s.is_embedded);
  const highRiskSystems = systems.filter(
    (s) => s.risk_level === RiskLevel.HIGH || s.risk_level === RiskLevel.UNACCEPTABLE,
  );
  const highRiskMissingDocs = highRiskSystems.filter((s) => !s.compliance_notes);
  const missingDataCategories = systems.filter((s) => !s.data_categories || s.data_categories.length === 0);
  const missingPurpose = systems.filter((s) => !s.purpose);
  const unreviewedVendors = embeddedSystems.filter((s) => {
    const v = vendors.find((vp) => vp.name.toLowerCase() === (s.vendor || "").toLowerCase());
    return !v || v.dpa_status === "missing" || v.approval_status === "unreviewed";
  });
  const openCriticalIncidents = incidents.filter(
    (i) => i.status !== "resolved" && (i.severity === "critical" || i.severity === "high"),
  );

  const mk = (
    id: string,
    reference: string,
    title: string,
    description: string,
    failing: AISystem[],
    denominator = total,
    na = false,
  ): ComplianceControlResult => {
    const passed = na ? 0 : Math.max(0, denominator - failing.length);
    return {
      id,
      reference,
      title,
      description,
      passed_count: passed,
      total_count: denominator,
      status: na || denominator === 0 ? "not_applicable" : failing.length === 0 ? "pass" : "gap",
      affected_system_ids: failing.map((s) => s.id),
    };
  };

  const pct = (controls: ComplianceControlResult[]): number => {
    const applicable = controls.filter((c) => c.status !== "not_applicable");
    if (!applicable.length) return 100;
    const sum = applicable.reduce(
      (acc, c) => acc + (c.total_count > 0 ? c.passed_count / c.total_count : 1),
      0,
    );
    return Math.round((sum / applicable.length) * 100);
  };

  const euControls: ComplianceControlResult[] = [
    mk(
      "eu-register",
      "Art. 49 / Inventory",
      "Shadow AI Eliminated from Active Use",
      "All discovered internal and embedded AI systems are registered and triaged.",
      shadowSystems,
    ),
    mk(
      "eu-owner",
      "Art. 9 / Governance",
      "Accountable System Ownership",
      "Every AI system has an assigned team or individual owner.",
      missingOwner,
    ),
    mk(
      "eu-risk",
      "Art. 6 / Risk",
      "Risk Tier Classification Completed",
      "All active systems carry a human-reviewed risk level beyond unknown.",
      unknownRisk,
    ),
    mk(
      "eu-high-docs",
      "Art. 11 & 14",
      "High-Risk Documentation & Oversight Notes",
      "High or unacceptable risk systems contain documented oversight and mitigation notes.",
      highRiskMissingDocs,
      highRiskSystems.length,
      highRiskSystems.length === 0,
    ),
    mk(
      "eu-audit",
      "Art. 17 / QMS",
      "Recorded Governance Review Timestamp",
      "Each active system has undergone at least one recorded governance audit.",
      neverAudited,
    ),
  ];

  const isoControls: ComplianceControlResult[] = [
    mk(
      "iso-scope",
      "ISO 42001 §4–6",
      "Context & Intended Purpose Defined",
      "AI systems document business purpose and affected workflows.",
      missingPurpose,
    ),
    mk(
      "iso-inventory",
      "ISO 42001 A.6",
      "Third-Party & Embedded AI Vendor Review",
      "Embedded SaaS AI tools link to reviewed vendor profiles with DPA tracking.",
      unreviewedVendors,
      embeddedSystems.length,
      embeddedSystems.length === 0,
    ),
    mk(
      "iso-risk",
      "ISO 42001 §6.1",
      "Risk Assessments Completed",
      "Systems have assigned risk tiers aligned with organizational risk appetite.",
      unknownRisk,
    ),
    mk(
      "iso-audit",
      "ISO 42001 §9.2",
      "Internal Audit Coverage",
      "Recorded audit timestamp present for active AI inventory.",
      neverAudited,
    ),
  ];

  const nistControls: ComplianceControlResult[] = [
    mk("nist-govern", "GOVERN 1.3", "Roles & Accountability Assigned", "Named owners assigned per AI system.", missingOwner),
    mk("nist-map", "MAP 1.1", "Intended Purpose & Context Mapped", "Business purpose captured in the canonical register.", missingPurpose),
    mk("nist-measure", "MEASURE 2.6", "Risk Profile Classified", "Risk tier assigned for prioritization and monitoring.", unknownRisk),
    {
      id: "nist-manage",
      reference: "MANAGE 4.1",
      title: "High/Critical Open AI Incidents Resolved",
      description: "Active incident response tracking across reported AI threats and violations.",
      passed_count: openCriticalIncidents.length === 0 ? 1 : 0,
      total_count: 1,
      status: openCriticalIncidents.length === 0 ? "pass" : "gap",
      affected_system_ids: Array.from(
        new Set(openCriticalIncidents.flatMap((i) => i.affected_system_ids)),
      ),
    },
  ];

  const gdprControls: ComplianceControlResult[] = [
    mk(
      "gdpr-data",
      "Art. 30 RoPA",
      "Data Processing Categories Documented",
      "Data categories processed by each AI system are explicitly cataloged.",
      missingDataCategories,
    ),
    mk(
      "gdpr-vendor",
      "Art. 28 Processors",
      "Vendor DPA Verification",
      "Embedded SaaS AI vendors have verified DPA status.",
      unreviewedVendors,
      embeddedSystems.length,
      embeddedSystems.length === 0,
    ),
    mk(
      "gdpr-dpia",
      "Art. 35 DPIA",
      "High-Risk Compliance Notes Present",
      "High-risk processing carries DPIA/compliance documentation.",
      highRiskMissingDocs,
      highRiskSystems.length,
      highRiskSystems.length === 0,
    ),
  ];

  const disclaimer =
    "Readiness mapping is a traceability aid derived from register metadata. It does not constitute legal advice or certify regulatory compliance.";

  return [
    {
      id: "eu_ai_act",
      name: "EU AI Act",
      version: "2026.1",
      disclaimer,
      readiness_pct: pct(euControls),
      controls: euControls,
    },
    {
      id: "iso_42001",
      name: "ISO/IEC 42001",
      version: "2023.1",
      disclaimer,
      readiness_pct: pct(isoControls),
      controls: isoControls,
    },
    {
      id: "nist_ai_rmf",
      name: "NIST AI RMF",
      version: "1.0",
      disclaimer,
      readiness_pct: pct(nistControls),
      controls: nistControls,
    },
    {
      id: "gdpr_ai",
      name: "GDPR (AI Processing)",
      version: "2016/679",
      disclaimer,
      readiness_pct: pct(gdprControls),
      controls: gdprControls,
    },
    {
      id: "soc_2",
      name: "SOC 2 (Trust Services)",
      version: "2022",
      disclaimer,
      readiness_pct: pct([
        mk("soc2-cc6", "CC6.1", "Access & Ownership Accountability", "All active AI systems have named accountable owners.", missingOwner),
        mk("soc2-cc7", "CC7.2", "Shadow AI Monitoring & Triage", "No unresolved shadow AI systems remain outside governance.", shadowSystems),
        {
          id: "soc2-cc7-inc",
          reference: "CC7.3",
          title: "High/Critical Incident Response",
          description: "Open high/critical AI incidents are actively resolved or mitigated.",
          passed_count: openCriticalIncidents.length === 0 ? 1 : 0,
          total_count: 1,
          status: openCriticalIncidents.length === 0 ? "pass" : "gap",
          affected_system_ids: Array.from(new Set(openCriticalIncidents.flatMap((i) => i.affected_system_ids))),
        },
        mk("soc2-cc9", "CC9.2", "Vendor & Third-Party Risk Management", "Embedded SaaS AI tools link to vendors with verified DPAs.", unreviewedVendors, embeddedSystems.length, embeddedSystems.length === 0),
      ]),
      controls: [
        mk("soc2-cc6", "CC6.1", "Access & Ownership Accountability", "All active AI systems have named accountable owners.", missingOwner),
        mk("soc2-cc7", "CC7.2", "Shadow AI Monitoring & Triage", "No unresolved shadow AI systems remain outside governance.", shadowSystems),
        {
          id: "soc2-cc7-inc",
          reference: "CC7.3",
          title: "High/Critical Incident Response",
          description: "Open high/critical AI incidents are actively resolved or mitigated.",
          passed_count: openCriticalIncidents.length === 0 ? 1 : 0,
          total_count: 1,
          status: openCriticalIncidents.length === 0 ? "pass" : "gap",
          affected_system_ids: Array.from(new Set(openCriticalIncidents.flatMap((i) => i.affected_system_ids))),
        },
        mk("soc2-cc9", "CC9.2", "Vendor & Third-Party Risk Management", "Embedded SaaS AI tools link to vendors with verified DPAs.", unreviewedVendors, embeddedSystems.length, embeddedSystems.length === 0),
      ],
    },
    {
      id: "iso_27001",
      name: "ISO/IEC 27001",
      version: "2022",
      disclaimer,
      readiness_pct: pct([
        mk("iso27-a59", "A.5.9", "AI Asset Inventory Complete", "All discovered AI assets are registered with ownership.", missingOwner),
        mk("iso27-a519", "A.5.19", "Supplier Security Review", "Third-party embedded AI vendors carry DPA verification.", unreviewedVendors, embeddedSystems.length, embeddedSystems.length === 0),
        mk("iso27-a512", "A.5.12", "Information Classification", "Data processing categories are cataloged per AI asset.", missingDataCategories),
        mk("iso27-a82", "A.8.2 / Audit", "Periodic Security Audit Logged", "Systems carry a recorded governance audit timestamp.", neverAudited),
      ]),
      controls: [
        mk("iso27-a59", "A.5.9", "AI Asset Inventory Complete", "All discovered AI assets are registered with ownership.", missingOwner),
        mk("iso27-a519", "A.5.19", "Supplier Security Review", "Third-party embedded AI vendors carry DPA verification.", unreviewedVendors, embeddedSystems.length, embeddedSystems.length === 0),
        mk("iso27-a512", "A.5.12", "Information Classification", "Data processing categories are cataloged per AI asset.", missingDataCategories),
        mk("iso27-a82", "A.8.2 / Audit", "Periodic Security Audit Logged", "Systems carry a recorded governance audit timestamp.", neverAudited),
      ],
    },
  ];
}

export function runNaturalLanguageSearch(
  systems: AISystem[],
  rawQuery: string,
): NaturalQueryResult {
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return { raw_query: rawQuery, applied_filters: [], matches: systems };
  }

  const appliedFilters: string[] = [];
  let matches = [...systems];

  if (/\bshadow\b|\bunregistered\b/.test(q)) {
    matches = matches.filter((s) => s.is_shadow);
    appliedFilters.push("Shadow AI only");
  }
  if (/\bembedded\b|\bsaas\b/.test(q)) {
    matches = matches.filter((s) => s.is_embedded);
    appliedFilters.push("Embedded SaaS");
  }
  if (/\bno owner\b|\bmissing owner\b|\bunassigned\b/.test(q)) {
    matches = matches.filter((s) => !s.owner);
    appliedFilters.push("Missing owner");
  }
  if (/\bunclassified\b|\bunknown risk\b/.test(q)) {
    matches = matches.filter((s) => s.risk_level === RiskLevel.UNKNOWN);
    appliedFilters.push("Risk: unknown");
  } else if (/\bhigh risk\b|\bhigh-risk\b|\bcritical\b/.test(q)) {
    matches = matches.filter(
      (s) => s.risk_level === RiskLevel.HIGH || evaluateSystemRisk(s).score >= 60,
    );
    appliedFilters.push("High risk / elevated automated score");
  } else if (/\blimited risk\b/.test(q)) {
    matches = matches.filter((s) => s.risk_level === RiskLevel.LIMITED);
    appliedFilters.push("Risk: limited");
  } else if (/\bminimal risk\b/.test(q)) {
    matches = matches.filter((s) => s.risk_level === RiskLevel.MINIMAL);
    appliedFilters.push("Risk: minimal");
  }
  if (/\bnever audited\b|\bunaudited\b|\bneeds audit\b/.test(q)) {
    matches = matches.filter((s) => !s.last_audited);
    appliedFilters.push("Never audited");
  }
  if (/\bapproved\b/.test(q)) {
    matches = matches.filter((s) => s.status === SystemStatus.APPROVED);
    appliedFilters.push("Status: approved");
  }
  if (/\brestricted\b/.test(q)) {
    matches = matches.filter((s) => s.status === SystemStatus.RESTRICTED);
    appliedFilters.push("Status: restricted");
  }

  // Remaining specific terms match free text
  const stopWords = new Set([
    "show",
    "find",
    "list",
    "all",
    "the",
    "with",
    "that",
    "are",
    "and",
    "for",
    "only",
    "systems",
    "system",
    "ai",
    "tools",
    "shadow",
    "unregistered",
    "embedded",
    "saas",
    "no",
    "missing",
    "owner",
    "unassigned",
    "unclassified",
    "unknown",
    "high",
    "limited",
    "minimal",
    "risk",
    "critical",
    "never",
    "unaudited",
    "needs",
    "audit",
    "audited",
    "approved",
    "restricted",
  ]);
  const tokens = q
    .split(/[^a-z0-9_.-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !stopWords.has(t));

  if (tokens.length > 0) {
    matches = matches.filter((s) => {
      const hay = [
        s.name,
        s.description,
        s.purpose,
        s.owner,
        s.department,
        s.vendor,
        s.discovery_source,
        ...s.models_used,
        ...s.endpoints,
        ...s.data_categories,
        ...s.tags,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
    appliedFilters.push(`Text match: ${tokens.join(" ")}`);
  }

  return { raw_query: rawQuery, applied_filters: appliedFilters, matches };
}

export class EnterpriseGovernanceStore {
  readonly db: InventoryDatabase;

  constructor(db?: InventoryDatabase) {
    this.db = db ?? new InventoryDatabase(":memory:");
  }

  recordAudit(
    entry: Omit<AuditLogEntry, "id" | "timestamp">,
  ): AuditLogEntry {
    const full: AuditLogEntry = {
      id: randomUUID(),
      timestamp: utcNowIso(),
      ...entry,
    };
    this.db.sqlite
      .prepare(
        `INSERT INTO audit_log (id, timestamp, actor, action, entity_type, entity_id, entity_name, summary)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        full.id,
        full.timestamp,
        full.actor,
        full.action,
        full.entity_type,
        full.entity_id,
        full.entity_name,
        full.summary,
      );
    // Cap audit log retention at 2000 rows for embedded storage hygiene
    this.db.sqlite.exec(`
      DELETE FROM audit_log WHERE id NOT IN (
        SELECT id FROM audit_log ORDER BY timestamp DESC LIMIT 2000
      );
    `);
    return full;
  }

  listAuditLog(limit = 100): AuditLogEntry[] {
    const safeLimit = Math.min(500, Math.max(1, limit));
    return this.db.sqlite
      .prepare(
        `SELECT id, timestamp, actor, action, entity_type, entity_id, entity_name, summary
         FROM audit_log ORDER BY timestamp DESC LIMIT ?`,
      )
      .all(safeLimit) as unknown as AuditLogEntry[];
  }

  get auditLog(): AuditLogEntry[] {
    return this.listAuditLog(500);
  }

  recordConnectorRun(connectorId: string): void {
    this.db.sqlite
      .prepare(
        `INSERT INTO connector_runs (connector_id, last_run_at) VALUES (?, ?)
         ON CONFLICT(connector_id) DO UPDATE SET last_run_at = excluded.last_run_at`,
      )
      .run(connectorId, utcNowIso());
  }

  private getConnectorRun(connectorId: string): string | null {
    const row = this.db.sqlite
      .prepare("SELECT last_run_at FROM connector_runs WHERE connector_id = ?")
      .get(connectorId) as { last_run_at: string } | undefined;
    return row?.last_run_at ?? null;
  }

  getConnectors(): ConnectorStatus[] {
    const githubRepoSet = Boolean(process.env.GITHUB_REPO?.trim());
    const slackLive = Boolean(process.env.SLACK_BOT_TOKEN?.trim());
    const notionLive = Boolean(process.env.NOTION_TOKEN?.trim());
    const saasAutoFile = Boolean(process.env.SAAS_CATALOG_PATH?.trim());
    const telemetryAutoFile = Boolean(process.env.TELEMETRY_LOG_PATH?.trim());
    return [
      {
        id: "code_local_live",
        name: "Local Workspace Code Scanner",
        category: "code",
        mode: "live_ready",
        description: "Scans actual project files and dependency manifests on disk for 16 AI SDK signatures with line-level evidence.",
        required_env: [],
        last_run_at: this.getConnectorRun("code_local_live"),
        setup_hint: "Live now. Included automatically in Live Discovery Pulses; set CODE_SCAN_ROOT to target another repository.",
      },
      {
        id: "saas_catalog_live",
        name: "SaaS SSO / Procurement Analyzer",
        category: "saas",
        mode: "live_ready",
        description: "Parses real CSV/JSON vendor exports and matches 25 known embedded-AI SaaS products automatically.",
        required_env: [],
        last_run_at: this.getConnectorRun("saas_catalog_live"),
        setup_hint: saasAutoFile
          ? "Live import ready + SAAS_CATALOG_PATH configured for automated live pulses."
          : "Live import ready. Upload CSV/JSON files below or set SAAS_CATALOG_PATH for automated live pulses.",
      },
      {
        id: "telemetry_log_live",
        name: "API Gateway Log Analyzer",
        category: "telemetry",
        mode: "live_ready",
        description: "Parses real gateway/proxy logs (JSONL, Envoy, Kong, text) to detect outbound calls to 15 AI provider endpoints.",
        required_env: [],
        last_run_at: this.getConnectorRun("telemetry_log_live"),
        setup_hint: telemetryAutoFile
          ? "Live import ready + TELEMETRY_LOG_PATH configured for automated live pulses."
          : "Live now. Upload or paste outbound proxy logs below or set TELEMETRY_LOG_PATH for automated live pulses.",
      },
      {
        id: "github_live",
        name: "GitHub Repository Connector",
        category: "cloud",
        mode: githubRepoSet ? "live_ready" : "live_unconfigured",
        description: "Scans public owner/repo repositories directly or private repos (with GITHUB_TOKEN) for AI SDK manifests.",
        required_env: ["GITHUB_REPO"],
        last_run_at: this.getConnectorRun("github_live"),
        setup_hint: githubRepoSet
          ? "Configured via GITHUB_REPO for automated pulses (public repos work tokenless; set GITHUB_TOKEN for private repos)."
          : "Scan any public owner/repo live in Workbench below, or set GITHUB_REPO (+ GITHUB_TOKEN for private repos).",
      },
      {
        id: "slack_live",
        name: "Slack Workspace AI Discovery",
        category: "saas",
        mode: slackLive ? "live_ready" : "live_unconfigured",
        description: "Connects to Slack Web API (auth.test & integrationLogs) to discover active Slack AI / bot integrations.",
        required_env: ["SLACK_BOT_TOKEN"],
        last_run_at: this.getConnectorRun("slack_live"),
        setup_hint: slackLive
          ? "Configured via SLACK_BOT_TOKEN in server environment variables."
          : "Not configured: set SLACK_BOT_TOKEN in server environment variables.",
      },
      {
        id: "notion_live",
        name: "Notion Workspace AI Discovery",
        category: "saas",
        mode: notionLive ? "live_ready" : "live_unconfigured",
        description: "Connects to Notion API (users/me & search) to verify workspace access and register Notion AI.",
        required_env: ["NOTION_TOKEN"],
        last_run_at: this.getConnectorRun("notion_live"),
        setup_hint: notionLive
          ? "Configured via NOTION_TOKEN in server environment variables."
          : "Not configured: set NOTION_TOKEN in server environment variables.",
      },
      {
        id: "code_scan",
        name: "Code Scan (Demo Adapter)",
        category: "code",
        mode: "simulated",
        description: "Generates representative code shadow AI findings for training and demo pulses.",
        required_env: [],
        last_run_at: this.getConnectorRun("code_scan"),
        setup_hint: "Optional simulated demo adapter. Use Live Pulse mode or Local Workspace Code Scanner for real scans.",
      },
      {
        id: "saas_scan",
        name: "SaaS Scan (Demo Adapter)",
        category: "saas",
        mode: "simulated",
        description: "Generates representative embedded SaaS AI records for training and demo pulses.",
        required_env: [],
        last_run_at: this.getConnectorRun("saas_scan"),
        setup_hint: "Optional simulated demo adapter. Use Live Pulse mode or SaaS SSO / Procurement Analyzer for real catalogs.",
      },
      {
        id: "api_telemetry",
        name: "API Telemetry (Demo Adapter)",
        category: "telemetry",
        mode: "simulated",
        description: "Generates representative shadow LLM traffic signals for training and demo pulses.",
        required_env: [],
        last_run_at: this.getConnectorRun("api_telemetry"),
        setup_hint: "Optional simulated demo adapter. Use Live Pulse mode or API Gateway Log Analyzer for real logs.",
      },
    ];
  }

  seedDefaults(): void {
    if (this.vendorCount() > 0) return;
    const now = utcNowIso();
    const defaults: Array<Omit<VendorProfile, "id" | "updated_at">> = [
      {
        name: "Salesforce",
        ai_provider_type: "Embedded SaaS AI (Einstein)",
        approval_status: "under_review",
        risk_tier: "medium",
        dpa_status: "pending",
        training_opt_out: "confirmed",
        security_notes: "Einstein Trust Layer review in progress for CRM summarization.",
        last_reviewed: null,
        next_review_due: null,
      },
      {
        name: "Notion",
        ai_provider_type: "Embedded SaaS AI (Workspace)",
        approval_status: "unreviewed",
        risk_tier: "medium",
        dpa_status: "missing",
        training_opt_out: "unknown",
        security_notes: "Verify workspace-level AI access and data retention before approval.",
        last_reviewed: null,
        next_review_due: null,
      },
      {
        name: "GitHub / Microsoft",
        ai_provider_type: "Embedded SaaS AI (Copilot)",
        approval_status: "approved",
        risk_tier: "low",
        dpa_status: "signed",
        training_opt_out: "confirmed",
        security_notes: "Enterprise seat policy enforces zero training on customer code.",
        last_reviewed: now,
        next_review_due: null,
      },
      {
        name: "Internal",
        ai_provider_type: "Internal Engineering Build",
        approval_status: "approved",
        risk_tier: "low",
        dpa_status: "not_required",
        training_opt_out: "confirmed",
        security_notes: "Governed under internal security baseline and peer review.",
        last_reviewed: now,
        next_review_due: null,
      },
    ];
    for (const d of defaults) {
      this.upsertVendor(d);
    }
  }

  vendorCount(): number {
    const row = this.db.sqlite
      .prepare("SELECT COUNT(*) AS cnt FROM vendors")
      .get() as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  upsertVendor(input: Partial<VendorProfile> & { name: string }): VendorProfile {
    const trimmed = input.name.trim();
    if (!trimmed) throw new Error("Vendor name cannot be empty");
    const nameLower = trimmed.toLowerCase();

    const existing = (input.id
      ? this.db.sqlite
          .prepare("SELECT * FROM vendors WHERE id = ? OR name_lower = ? LIMIT 1")
          .get(input.id, nameLower)
      : this.db.sqlite
          .prepare("SELECT * FROM vendors WHERE name_lower = ? LIMIT 1")
          .get(nameLower)) as VendorProfile | undefined;

    const now = utcNowIso();
    const record: VendorProfile = {
      id: existing?.id ?? input.id ?? randomUUID(),
      name: trimmed,
      ai_provider_type: input.ai_provider_type?.trim() || existing?.ai_provider_type || "SaaS / Model Provider",
      approval_status: input.approval_status ?? existing?.approval_status ?? "unreviewed",
      risk_tier: input.risk_tier ?? existing?.risk_tier ?? "unknown",
      dpa_status: input.dpa_status ?? existing?.dpa_status ?? "missing",
      training_opt_out: input.training_opt_out ?? existing?.training_opt_out ?? "unknown",
      security_notes: input.security_notes !== undefined ? input.security_notes : (existing?.security_notes ?? null),
      last_reviewed: input.last_reviewed !== undefined ? input.last_reviewed : (existing?.last_reviewed ?? null),
      next_review_due: input.next_review_due !== undefined ? input.next_review_due : (existing?.next_review_due ?? null),
      updated_at: now,
    };

    this.db.sqlite
      .prepare(
        `INSERT INTO vendors (
          id, name, name_lower, ai_provider_type, approval_status, risk_tier,
          dpa_status, training_opt_out, security_notes, last_reviewed, next_review_due, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          name_lower = excluded.name_lower,
          ai_provider_type = excluded.ai_provider_type,
          approval_status = excluded.approval_status,
          risk_tier = excluded.risk_tier,
          dpa_status = excluded.dpa_status,
          training_opt_out = excluded.training_opt_out,
          security_notes = excluded.security_notes,
          last_reviewed = excluded.last_reviewed,
          next_review_due = excluded.next_review_due,
          updated_at = excluded.updated_at`,
      )
      .run(
        record.id,
        record.name,
        nameLower,
        record.ai_provider_type,
        record.approval_status,
        record.risk_tier,
        record.dpa_status,
        record.training_opt_out,
        record.security_notes,
        record.last_reviewed,
        record.next_review_due,
        record.updated_at,
      );

    return record;
  }

  listVendors(): VendorProfile[] {
    return this.db.sqlite
      .prepare(
        `SELECT id, name, ai_provider_type, approval_status, risk_tier, dpa_status,
                training_opt_out, security_notes, last_reviewed, next_review_due, updated_at
         FROM vendors ORDER BY name ASC`,
      )
      .all() as unknown as VendorProfile[];
  }

  deleteVendor(id: string): boolean {
    const result = this.db.sqlite.prepare("DELETE FROM vendors WHERE id = ?").run(id);
    return Number(result.changes) > 0;
  }

  private mapIncidentRow(row: {
    id: string;
    title: string;
    category: AIIncident["category"];
    severity: AIIncident["severity"];
    status: AIIncident["status"];
    affected_system_ids_json: string;
    affected_system_names_json: string;
    source: "manual_registration";
    description: string;
    remediation_plan: string | null;
    reporter: string;
    created_at: string;
    updated_at: string;
    timeline_json: string;
  }): AIIncident {
    let ids: string[] = [];
    let names: string[] = [];
    let timeline: IncidentTimelineEvent[] = [];
    try { ids = JSON.parse(row.affected_system_ids_json) as string[]; } catch { ids = []; }
    try { names = JSON.parse(row.affected_system_names_json) as string[]; } catch { names = []; }
    try { timeline = JSON.parse(row.timeline_json) as IncidentTimelineEvent[]; } catch { timeline = []; }
    return {
      id: row.id,
      title: row.title,
      category: row.category,
      severity: row.severity,
      status: row.status,
      affected_system_ids: Array.isArray(ids) ? ids : [],
      affected_system_names: Array.isArray(names) ? names : [],
      source: "manual_registration",
      description: row.description,
      remediation_plan: row.remediation_plan,
      reporter: row.reporter,
      created_at: row.created_at,
      updated_at: row.updated_at,
      timeline: Array.isArray(timeline) ? timeline : [],
    };
  }

  createIncident(input: {
    title: string;
    category: AIIncident["category"];
    severity: AIIncident["severity"];
    description: string;
    affected_system_ids?: string[];
    affected_system_names?: string[];
    reporter?: string;
    remediation_plan?: string | null;
  }): AIIncident {
    const now = utcNowIso();
    const reporter = input.reporter?.trim() || "Security Team";
    const inc: AIIncident = {
      id: randomUUID(),
      title: input.title.trim(),
      category: input.category,
      severity: input.severity,
      status: "open",
      affected_system_ids: input.affected_system_ids ?? [],
      affected_system_names: input.affected_system_names ?? [],
      source: "manual_registration",
      description: input.description.trim(),
      remediation_plan: input.remediation_plan?.trim() || null,
      reporter,
      created_at: now,
      updated_at: now,
      timeline: [{ timestamp: now, actor: reporter, note: "Incident registered." }],
    };

    this.db.sqlite
      .prepare(
        `INSERT INTO incidents (
          id, title, category, severity, status, affected_system_ids_json,
          affected_system_names_json, source, description, remediation_plan,
          reporter, created_at, updated_at, timeline_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        inc.id,
        inc.title,
        inc.category,
        inc.severity,
        inc.status,
        JSON.stringify(inc.affected_system_ids),
        JSON.stringify(inc.affected_system_names),
        inc.source,
        inc.description,
        inc.remediation_plan,
        inc.reporter,
        inc.created_at,
        inc.updated_at,
        JSON.stringify(inc.timeline),
      );
    return inc;
  }

  updateIncident(
    id: string,
    patch: {
      status?: AIIncident["status"];
      severity?: AIIncident["severity"];
      remediation_plan?: string | null;
      note?: string;
      actor?: string;
    },
  ): AIIncident | null {
    const row = this.db.sqlite
      .prepare("SELECT * FROM incidents WHERE id = ?")
      .get(id) as Parameters<EnterpriseGovernanceStore["mapIncidentRow"]>[0] | undefined;
    if (!row) return null;

    const existing = this.mapIncidentRow(row);
    const now = utcNowIso();
    const actor = patch.actor?.trim() || "Governance Team";
    if (patch.status && patch.status !== existing.status) {
      existing.timeline.push({
        timestamp: now,
        actor,
        note: `Status changed from ${existing.status} to ${patch.status}.`,
      });
      existing.status = patch.status;
    }
    if (patch.severity) existing.severity = patch.severity;
    if (patch.remediation_plan !== undefined) {
      existing.remediation_plan = patch.remediation_plan?.trim() || null;
    }
    if (patch.note?.trim()) {
      existing.timeline.push({ timestamp: now, actor, note: patch.note.trim() });
    }
    existing.updated_at = now;

    this.db.sqlite
      .prepare(
        `UPDATE incidents SET status = ?, severity = ?, remediation_plan = ?, updated_at = ?, timeline_json = ?
         WHERE id = ?`,
      )
      .run(
        existing.status,
        existing.severity,
        existing.remediation_plan,
        existing.updated_at,
        JSON.stringify(existing.timeline),
        id,
      );

    return existing;
  }

  listIncidents(): AIIncident[] {
    const rows = this.db.sqlite
      .prepare("SELECT * FROM incidents ORDER BY updated_at DESC")
      .all() as unknown as Array<Parameters<EnterpriseGovernanceStore["mapIncidentRow"]>[0]>;
    return rows.map((r) => this.mapIncidentRow(r));
  }

  recordDecision(input: {
    system_id: string;
    system_name: string;
    decision: GovernanceDecision["decision"];
    reviewer: string;
    rationale: string;
    review_due?: string | null;
  }): GovernanceDecision {
    const record: GovernanceDecision = {
      id: randomUUID(),
      system_id: input.system_id,
      system_name: input.system_name,
      decision: input.decision,
      reviewer: input.reviewer.trim() || "AI Governance Committee",
      rationale: input.rationale.trim(),
      review_due: input.review_due?.trim() || null,
      decided_at: utcNowIso(),
    };
    this.db.sqlite
      .prepare(
        `INSERT INTO governance_decisions (id, system_id, system_name, decision, reviewer, rationale, review_due, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.system_id,
        record.system_name,
        record.decision,
        record.reviewer,
        record.rationale,
        record.review_due,
        record.decided_at,
      );
    return record;
  }

  listDecisions(limit = 200): GovernanceDecision[] {
    return this.db.sqlite
      .prepare(
        `SELECT id, system_id, system_name, decision, reviewer, rationale, review_due, decided_at
         FROM governance_decisions ORDER BY decided_at DESC LIMIT ?`,
      )
      .all(limit) as unknown as GovernanceDecision[];
  }

  get decisions(): GovernanceDecision[] {
    return this.listDecisions(200);
  }

  buildAnalytics(systems: AISystem[]): {
    total_systems: number;
    automated_risk_summary: { avg_score: number; p0_count: number; p1_count: number; aligned_count: number };
    by_department: Record<string, number>;
    by_vendor: Record<string, number>;
    assessments: RiskAssessment[];
  } {
    const assessments = systems.map(evaluateSystemRisk);
    const byDepartment: Record<string, number> = {};
    const byVendor: Record<string, number> = {};

    for (const s of systems) {
      const dept = s.department?.trim() || "Unassigned";
      const vendor = s.vendor?.trim() || "Unspecified";
      byDepartment[dept] = (byDepartment[dept] ?? 0) + 1;
      byVendor[vendor] = (byVendor[vendor] ?? 0) + 1;
    }

    const avgScore =
      assessments.length > 0
        ? Math.round(assessments.reduce((sum, a) => sum + a.score, 0) / assessments.length)
        : 0;

    return {
      total_systems: systems.length,
      automated_risk_summary: {
        avg_score: avgScore,
        p0_count: assessments.filter((a) => a.review_priority === "P0").length,
        p1_count: assessments.filter((a) => a.review_priority === "P1").length,
        aligned_count: assessments.filter((a) => a.aligned_with_human).length,
      },
      by_department: byDepartment,
      by_vendor: byVendor,
      assessments: assessments.sort((a, b) => b.score - a.score),
    };
  }

  recordSystemChange(input: {
    system_id: string;
    system_name: string;
    change_type: string;
    actor: string;
    summary: string;
    changes?: Record<string, unknown>;
  }): {
    id: string;
    system_id: string;
    system_name: string;
    change_type: string;
    actor: string;
    summary: string;
    changes: Record<string, unknown>;
    changed_at: string;
  } {
    const id = randomUUID();
    const changedAt = utcNowIso();
    const changes = input.changes ?? {};
    this.db.sqlite
      .prepare(
        `INSERT INTO system_change_history (id, system_id, system_name, change_type, actor, summary, changes_json, changed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.system_id,
        input.system_name,
        input.change_type,
        input.actor,
        input.summary,
        JSON.stringify(changes),
        changedAt,
      );
    return {
      id,
      system_id: input.system_id,
      system_name: input.system_name,
      change_type: input.change_type,
      actor: input.actor,
      summary: input.summary,
      changes,
      changed_at: changedAt,
    };
  }

  listSystemHistory(systemId: string, limit = 50): Array<{
    id: string;
    system_id: string;
    system_name: string;
    change_type: string;
    actor: string;
    summary: string;
    changes: Record<string, unknown>;
    changed_at: string;
  }> {
    const rows = this.db.sqlite
      .prepare(
        `SELECT id, system_id, system_name, change_type, actor, summary, changes_json, changed_at
         FROM system_change_history WHERE system_id = ? ORDER BY changed_at DESC LIMIT ?`,
      )
      .all(systemId, limit) as Array<{
      id: string;
      system_id: string;
      system_name: string;
      change_type: string;
      actor: string;
      summary: string;
      changes_json: string;
      changed_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      system_id: r.system_id,
      system_name: r.system_name,
      change_type: r.change_type,
      actor: r.actor,
      summary: r.summary,
      changes: (() => {
        try {
          return JSON.parse(r.changes_json) as Record<string, unknown>;
        } catch {
          return {};
        }
      })(),
      changed_at: r.changed_at,
    }));
  }

  recordExport(input: {
    format: string;
    report_version: string;
    actor: string;
    record_count: number;
    filter_summary?: string | null;
    checksum_sha256: string;
  }): {
    id: string;
    format: string;
    report_version: string;
    actor: string;
    record_count: number;
    filter_summary: string | null;
    checksum_sha256: string;
    exported_at: string;
  } {
    const id = randomUUID();
    const exportedAt = utcNowIso();
    const filterSummary = input.filter_summary ?? null;
    this.db.sqlite
      .prepare(
        `INSERT INTO export_history (id, format, report_version, actor, record_count, filter_summary, checksum_sha256, exported_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.format,
        input.report_version,
        input.actor,
        input.record_count,
        filterSummary,
        input.checksum_sha256,
        exportedAt,
      );
    return {
      id,
      format: input.format,
      report_version: input.report_version,
      actor: input.actor,
      record_count: input.record_count,
      filter_summary: filterSummary,
      checksum_sha256: input.checksum_sha256,
      exported_at: exportedAt,
    };
  }

  listExportHistory(limit = 50): Array<{
    id: string;
    format: string;
    report_version: string;
    actor: string;
    record_count: number;
    filter_summary: string | null;
    checksum_sha256: string;
    exported_at: string;
  }> {
    return this.db.sqlite
      .prepare(
        `SELECT id, format, report_version, actor, record_count, filter_summary, checksum_sha256, exported_at
         FROM export_history ORDER BY exported_at DESC LIMIT ?`,
      )
      .all(limit) as unknown as Array<{
      id: string;
      format: string;
      report_version: string;
      actor: string;
      record_count: number;
      filter_summary: string | null;
      checksum_sha256: string;
      exported_at: string;
    }>;
  }

  saveQuestionnaireResponse(input: {
    framework_id: string;
    question_id: string;
    question_text: string;
    response: "yes" | "partial" | "no" | "n_a";
    owner?: string | null;
    evidence_note?: string | null;
    updated_by: string;
  }): {
    id: string;
    framework_id: string;
    question_id: string;
    question_text: string;
    response: "yes" | "partial" | "no" | "n_a";
    owner: string | null;
    evidence_note: string | null;
    updated_by: string;
    updated_at: string;
  } {
    const existing = this.db.sqlite
      .prepare("SELECT id FROM compliance_assessments WHERE framework_id = ? AND question_id = ?")
      .get(input.framework_id, input.question_id) as { id: string } | undefined;
    const id = existing?.id ?? randomUUID();
    const updatedAt = utcNowIso();
    const owner = input.owner?.trim() || null;
    const note = input.evidence_note?.trim() || null;
    this.db.sqlite
      .prepare(
        `INSERT INTO compliance_assessments (id, framework_id, question_id, question_text, response, owner, evidence_note, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (framework_id, question_id) DO UPDATE SET
           question_text = excluded.question_text,
           response = excluded.response,
           owner = excluded.owner,
           evidence_note = excluded.evidence_note,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`,
      )
      .run(
        id,
        input.framework_id,
        input.question_id,
        input.question_text,
        input.response,
        owner,
        note,
        input.updated_by,
        updatedAt,
      );
    return {
      id,
      framework_id: input.framework_id,
      question_id: input.question_id,
      question_text: input.question_text,
      response: input.response,
      owner,
      evidence_note: note,
      updated_by: input.updated_by,
      updated_at: updatedAt,
    };
  }

  listQuestionnaireResponses(frameworkId?: string): Array<{
    id: string;
    framework_id: string;
    question_id: string;
    question_text: string;
    response: "yes" | "partial" | "no" | "n_a";
    owner: string | null;
    evidence_note: string | null;
    updated_by: string;
    updated_at: string;
  }> {
    if (frameworkId) {
      return this.db.sqlite
        .prepare(
          `SELECT * FROM compliance_assessments WHERE framework_id = ? ORDER BY question_id ASC`,
        )
        .all(frameworkId) as unknown as Array<{
        id: string;
        framework_id: string;
        question_id: string;
        question_text: string;
        response: "yes" | "partial" | "no" | "n_a";
        owner: string | null;
        evidence_note: string | null;
        updated_by: string;
        updated_at: string;
      }>;
    }
    return this.db.sqlite
      .prepare(`SELECT * FROM compliance_assessments ORDER BY framework_id ASC, question_id ASC`)
      .all() as unknown as Array<{
      id: string;
      framework_id: string;
      question_id: string;
      question_text: string;
      response: "yes" | "partial" | "no" | "n_a";
      owner: string | null;
      evidence_note: string | null;
      updated_by: string;
      updated_at: string;
    }>;
  }

  addEvidence(input: {
    entity_type: "system" | "vendor" | "incident" | "compliance";
    entity_id: string;
    title: string;
    reference_type: "url" | "document_ref" | "ticket";
    reference_value: string;
    notes?: string | null;
    added_by: string;
  }): {
    id: string;
    entity_type: "system" | "vendor" | "incident" | "compliance";
    entity_id: string;
    title: string;
    reference_type: "url" | "document_ref" | "ticket";
    reference_value: string;
    notes: string | null;
    added_by: string;
    created_at: string;
  } {
    const id = randomUUID();
    const createdAt = utcNowIso();
    const notes = input.notes?.trim() || null;
    this.db.sqlite
      .prepare(
        `INSERT INTO evidence_attachments (id, entity_type, entity_id, title, reference_type, reference_value, notes, added_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.entity_type,
        input.entity_id,
        input.title,
        input.reference_type,
        input.reference_value,
        notes,
        input.added_by,
        createdAt,
      );
    return {
      id,
      entity_type: input.entity_type,
      entity_id: input.entity_id,
      title: input.title,
      reference_type: input.reference_type,
      reference_value: input.reference_value,
      notes,
      added_by: input.added_by,
      created_at: createdAt,
    };
  }

  listEvidence(entityType?: string, entityId?: string): Array<{
    id: string;
    entity_type: "system" | "vendor" | "incident" | "compliance";
    entity_id: string;
    title: string;
    reference_type: "url" | "document_ref" | "ticket";
    reference_value: string;
    notes: string | null;
    added_by: string;
    created_at: string;
  }> {
    if (entityType && entityId) {
      return this.db.sqlite
        .prepare(
          `SELECT * FROM evidence_attachments WHERE entity_type = ? AND entity_id = ? ORDER BY created_at DESC`,
        )
        .all(entityType, entityId) as unknown as Array<{
        id: string;
        entity_type: "system" | "vendor" | "incident" | "compliance";
        entity_id: string;
        title: string;
        reference_type: "url" | "document_ref" | "ticket";
        reference_value: string;
        notes: string | null;
        added_by: string;
        created_at: string;
      }>;
    }
    if (entityType) {
      return this.db.sqlite
        .prepare(`SELECT * FROM evidence_attachments WHERE entity_type = ? ORDER BY created_at DESC`)
        .all(entityType) as unknown as Array<{
        id: string;
        entity_type: "system" | "vendor" | "incident" | "compliance";
        entity_id: string;
        title: string;
        reference_type: "url" | "document_ref" | "ticket";
        reference_value: string;
        notes: string | null;
        added_by: string;
        created_at: string;
      }>;
    }
    return this.db.sqlite
      .prepare(`SELECT * FROM evidence_attachments ORDER BY created_at DESC LIMIT 200`)
      .all() as unknown as Array<{
      id: string;
      entity_type: "system" | "vendor" | "incident" | "compliance";
      entity_id: string;
      title: string;
      reference_type: "url" | "document_ref" | "ticket";
      reference_value: string;
      notes: string | null;
      added_by: string;
      created_at: string;
    }>;
  }

  deleteEvidence(id: string): boolean {
    const res = this.db.sqlite.prepare("DELETE FROM evidence_attachments WHERE id = ?").run(id);
    return Number(res.changes ?? 0) > 0;
  }

  getOrganizationSettings(): {
    id: string;
    organization_name: string;
    default_framework_id: string;
    default_review_days: number;
    audit_retention_days: number;
    ai_officer_contact: string | null;
    environment_label: string;
    updated_by: string;
    updated_at: string;
  } {
    const existing = this.db.sqlite
      .prepare("SELECT * FROM organization_settings WHERE id = 'default'")
      .get() as Record<string, unknown> | undefined;
    if (existing) {
      return {
        id: String(existing.id),
        organization_name: String(existing.organization_name),
        default_framework_id: String(existing.default_framework_id),
        default_review_days: Number(existing.default_review_days ?? 90),
        audit_retention_days: Number(existing.audit_retention_days ?? 365),
        ai_officer_contact: existing.ai_officer_contact ? String(existing.ai_officer_contact) : null,
        environment_label: String(existing.environment_label ?? "development"),
        updated_by: String(existing.updated_by ?? "system"),
        updated_at: String(existing.updated_at),
      };
    }
    const now = utcNowIso();
    this.db.sqlite
      .prepare(
        `INSERT INTO organization_settings (id, organization_name, default_framework_id, default_review_days, audit_retention_days, ai_officer_contact, environment_label, updated_by, updated_at)
         VALUES ('default', 'Cloud Dynasty Workspace', 'eu_ai_act', 90, 365, NULL, 'development', 'system', ?)`,
      )
      .run(now);
    return {
      id: "default",
      organization_name: "Cloud Dynasty Workspace",
      default_framework_id: "eu_ai_act",
      default_review_days: 90,
      audit_retention_days: 365,
      ai_officer_contact: null,
      environment_label: "development",
      updated_by: "system",
      updated_at: now,
    };
  }

  updateOrganizationSettings(
    patch: {
      organization_name?: string;
      default_framework_id?: string;
      default_review_days?: number;
      audit_retention_days?: number;
      ai_officer_contact?: string | null;
      environment_label?: string;
    },
    actor: string,
  ): ReturnType<EnterpriseGovernanceStore["getOrganizationSettings"]> {
    const cur = this.getOrganizationSettings();
    const next = {
      ...cur,
      organization_name: patch.organization_name?.trim() || cur.organization_name,
      default_framework_id: patch.default_framework_id?.trim() || cur.default_framework_id,
      default_review_days: patch.default_review_days ?? cur.default_review_days,
      audit_retention_days: patch.audit_retention_days ?? cur.audit_retention_days,
      ai_officer_contact:
        patch.ai_officer_contact !== undefined ? patch.ai_officer_contact?.trim() || null : cur.ai_officer_contact,
      environment_label: patch.environment_label?.trim() || cur.environment_label,
      updated_by: actor,
      updated_at: utcNowIso(),
    };
    this.db.sqlite
      .prepare(
        `UPDATE organization_settings
         SET organization_name = ?, default_framework_id = ?, default_review_days = ?, audit_retention_days = ?,
             ai_officer_contact = ?, environment_label = ?, updated_by = ?, updated_at = ?
         WHERE id = 'default'`,
      )
      .run(
        next.organization_name,
        next.default_framework_id,
        next.default_review_days,
        next.audit_retention_days,
        next.ai_officer_contact,
        next.environment_label,
        next.updated_by,
        next.updated_at,
      );
    return next;
  }
}
