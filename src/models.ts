import { randomUUID } from "node:crypto";

export function utcNowIso(): string {
  return new Date().toISOString();
}

export enum RiskLevel {
  MINIMAL = "minimal",
  LIMITED = "limited",
  HIGH = "high",
  UNACCEPTABLE = "unacceptable",
  UNKNOWN = "unknown",
}

export enum SystemStatus {
  DISCOVERED = "discovered",
  REGISTERED = "registered",
  UNDER_REVIEW = "under_review",
  APPROVED = "approved",
  RESTRICTED = "restricted",
  RETIRED = "retired",
  SHADOW = "shadow",
}

export enum DiscoverySource {
  MANUAL = "manual",
  CODE_SCAN = "code_scan",
  SAAS_SCAN = "saas_scan",
  API_TELEMETRY = "api_telemetry",
  NETWORK = "network",
  VENDOR_QUESTIONNAIRE = "vendor_questionnaire",
  SHADOW_DETECTOR = "shadow_detector",
  CONTINUOUS_PULSE = "continuous_pulse",
}

export interface AISystem {
  id: string;
  name: string;
  description: string | null;
  owner: string | null;
  department: string | null;
  vendor: string | null;
  version: string | null;
  risk_level: RiskLevel;
  status: SystemStatus;
  discovery_source: DiscoverySource;
  is_shadow: boolean;
  is_embedded: boolean;
  eu_ai_act_category: string | null;
  purpose: string | null;
  data_categories: string[];
  endpoints: string[];
  models_used: string[];
  last_seen: string;
  first_discovered: string;
  last_audited: string | null;
  evidence: string[];
  tags: string[];
  metadata: Record<string, unknown>;
  compliance_notes: string | null;
}

export interface AISystemAuditDict {
  id: string;
  name: string;
  description: string | null;
  owner: string | null;
  department: string | null;
  vendor: string | null;
  version: string | null;
  risk_level: string;
  status: string;
  discovery_source: string;
  is_shadow: boolean;
  is_embedded: boolean;
  eu_ai_act_category: string | null;
  purpose: string | null;
  data_categories: string[];
  endpoints: string[];
  models_used: string[];
  last_seen: string;
  first_discovered: string;
  last_audited: string | null;
  evidence: string[];
  tags: string[];
  compliance_notes: string | null;
}

export interface DiscoveryResult {
  source: DiscoverySource;
  systems_found: AISystem[];
  scanned_at: string;
  notes: string | null;
  confidence: number;
}

export interface InventorySnapshot {
  generated_at: string;
  total_systems: number;
  shadow_count: number;
  embedded_count: number;
  by_risk: Record<string, number>;
  by_status: Record<string, number>;
  systems: AISystem[];
  audit_ready: boolean;
  gaps: string[];
}

export interface PulseReport {
  pulse_id: string;
  run_at: string;
  discoveries: DiscoveryResult[];
  new_shadow_systems: number;
  updated_systems: number;
  inventory_health: "healthy" | "attention_required" | "gaps_present" | "unknown";
  recommendations: string[];
}

export type AISystemInput = Partial<AISystem> & { name: string };

export function isRiskLevel(value: unknown): value is RiskLevel {
  return typeof value === "string" && Object.values(RiskLevel).includes(value as RiskLevel);
}

export function isSystemStatus(value: unknown): value is SystemStatus {
  return typeof value === "string" && Object.values(SystemStatus).includes(value as SystemStatus);
}

export function isDiscoverySource(value: unknown): value is DiscoverySource {
  return (
    typeof value === "string" && Object.values(DiscoverySource).includes(value as DiscoverySource)
  );
}

export function createAISystem(input: AISystemInput): AISystem {
  if (typeof input.name !== "string" || !input.name.trim()) {
    throw new Error("name cannot be empty");
  }
  const now = utcNowIso();
  return {
    id: input.id ?? randomUUID(),
    name: input.name.trim(),
    description: input.description ?? null,
    owner: input.owner ?? null,
    department: input.department ?? null,
    vendor: input.vendor ?? null,
    version: input.version ?? null,
    risk_level: input.risk_level ?? RiskLevel.UNKNOWN,
    status: input.status ?? SystemStatus.DISCOVERED,
    discovery_source: input.discovery_source ?? DiscoverySource.MANUAL,
    is_shadow: Boolean(input.is_shadow ?? false),
    is_embedded: Boolean(input.is_embedded ?? false),
    eu_ai_act_category: input.eu_ai_act_category ?? null,
    purpose: input.purpose ?? null,
    data_categories: Array.isArray(input.data_categories) ? [...input.data_categories] : [],
    endpoints: Array.isArray(input.endpoints) ? [...input.endpoints] : [],
    models_used: Array.isArray(input.models_used) ? [...input.models_used] : [],
    last_seen: input.last_seen ?? now,
    first_discovered: input.first_discovered ?? now,
    last_audited: input.last_audited ?? null,
    evidence: Array.isArray(input.evidence) ? [...input.evidence] : [],
    tags: Array.isArray(input.tags) ? [...input.tags] : [],
    metadata: input.metadata && typeof input.metadata === "object" ? { ...input.metadata } : {},
    compliance_notes: input.compliance_notes ?? null,
  };
}

export function markSystemAudited(system: AISystem): void {
  system.last_audited = utcNowIso();
  if (system.status === SystemStatus.DISCOVERED) {
    system.status = SystemStatus.REGISTERED;
  }
}

export function toAuditDict(system: AISystem): AISystemAuditDict {
  return {
    id: system.id,
    name: system.name,
    description: system.description,
    owner: system.owner,
    department: system.department,
    vendor: system.vendor,
    version: system.version,
    risk_level: system.risk_level,
    status: system.status,
    discovery_source: system.discovery_source,
    is_shadow: system.is_shadow,
    is_embedded: system.is_embedded,
    eu_ai_act_category: system.eu_ai_act_category,
    purpose: system.purpose,
    data_categories: system.data_categories,
    endpoints: system.endpoints,
    models_used: system.models_used,
    last_seen: system.last_seen,
    first_discovered: system.first_discovered,
    last_audited: system.last_audited,
    evidence: system.evidence,
    tags: system.tags,
    compliance_notes: system.compliance_notes,
  };
}
