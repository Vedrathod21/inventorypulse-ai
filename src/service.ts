import { randomUUID } from "node:crypto";
import {
  ShadowAIDetector,
  type CodeSignal,
  type SaaSSignal,
  type TelemetrySignal,
} from "./discovery.js";
import {
  createAISystem,
  DiscoverySource,
  isDiscoverySource,
  isRiskLevel,
  isSystemStatus,
  markSystemAudited,
  RiskLevel,
  SystemStatus,
  toAuditDict,
  utcNowIso,
  type AISystem,
  type AISystemAuditDict,
  type DiscoveryResult,
  type InventorySnapshot,
  type PulseReport,
} from "./models.js";
import { sanitizeCsvCell } from "./enterprise.js";
import { InventoryRepository } from "./repository.js";

function uniqueStrings(items: string[]): string[] {
  return Array.from(new Set(items));
}

function escapeCsvCell(value: unknown): string {
  return sanitizeCsvCell(value);
}

export interface AuditExportPayload {
  brand: string;
  generated_at: string;
  audit_ready: boolean;
  summary: {
    total_systems: number;
    shadow_count: number;
    embedded_count: number;
    by_risk: Record<string, number>;
    by_status: Record<string, number>;
    gaps: string[];
  };
  systems: AISystemAuditDict[];
}

export interface SystemUpdatePatch {
  name?: string;
  description?: string | null;
  owner?: string | null;
  department?: string | null;
  vendor?: string | null;
  version?: string | null;
  risk_level?: RiskLevel;
  status?: SystemStatus;
  is_shadow?: boolean;
  is_embedded?: boolean;
  eu_ai_act_category?: string | null;
  purpose?: string | null;
  data_categories?: string[];
  endpoints?: string[];
  models_used?: string[];
  tags?: string[];
  compliance_notes?: string | null;
}

export interface BulkUpdateRequest {
  ids: string[];
  action: "mark_audited" | "assign_owner" | "set_risk" | "set_status";
  owner?: string;
  risk_level?: RiskLevel;
  eu_ai_act_category?: string | null;
  status?: SystemStatus;
}

export class InventoryPulseService {
  readonly repo: InventoryRepository;
  readonly detector: ShadowAIDetector;

  constructor(repo?: InventoryRepository) {
    this.repo = repo ?? new InventoryRepository();
    this.detector = new ShadowAIDetector();
  }

  register(system: AISystem): AISystem {
    const existing = this.repo.findByName(system.name);
    if (existing) {
      existing.last_seen = utcNowIso();
      existing.evidence = uniqueStrings([...existing.evidence, ...system.evidence]);
      if (system.is_shadow) {
        existing.is_shadow = true;
      }
      if (system.models_used.length > 0) {
        existing.models_used = uniqueStrings([...existing.models_used, ...system.models_used]);
      }
      if (system.endpoints.length > 0) {
        existing.endpoints = uniqueStrings([...existing.endpoints, ...system.endpoints]);
      }
      if (system.owner && !existing.owner) {
        existing.owner = system.owner;
      }
      return this.repo.upsert(existing);
    }
    return this.repo.upsert(system);
  }

  get(systemId: string): AISystem | null {
    return this.repo.get(systemId);
  }

  updateSystem(systemId: string, patch: SystemUpdatePatch): AISystem | null {
    const existing = this.repo.get(systemId);
    if (!existing) {
      return null;
    }
    if (patch.name !== undefined) {
      const trimmed = patch.name.trim();
      if (!trimmed) {
        throw new Error("name cannot be empty");
      }
      existing.name = trimmed;
    }
    if (patch.description !== undefined) existing.description = patch.description;
    if (patch.owner !== undefined) existing.owner = patch.owner?.trim() || null;
    if (patch.department !== undefined) existing.department = patch.department?.trim() || null;
    if (patch.vendor !== undefined) existing.vendor = patch.vendor?.trim() || null;
    if (patch.version !== undefined) existing.version = patch.version?.trim() || null;
    if (patch.risk_level !== undefined) existing.risk_level = patch.risk_level;
    if (patch.status !== undefined) existing.status = patch.status;
    if (patch.is_shadow !== undefined) existing.is_shadow = patch.is_shadow;
    if (patch.is_embedded !== undefined) existing.is_embedded = patch.is_embedded;
    if (patch.eu_ai_act_category !== undefined) {
      existing.eu_ai_act_category = patch.eu_ai_act_category?.trim() || null;
    }
    if (patch.purpose !== undefined) existing.purpose = patch.purpose?.trim() || null;
    if (patch.data_categories !== undefined) {
      existing.data_categories = uniqueStrings(patch.data_categories);
    }
    if (patch.endpoints !== undefined) existing.endpoints = uniqueStrings(patch.endpoints);
    if (patch.models_used !== undefined) existing.models_used = uniqueStrings(patch.models_used);
    if (patch.tags !== undefined) existing.tags = uniqueStrings(patch.tags);
    if (patch.compliance_notes !== undefined) {
      existing.compliance_notes = patch.compliance_notes?.trim() || null;
    }
    existing.last_seen = utcNowIso();
    return this.repo.upsert(existing);
  }

  deleteSystem(systemId: string): boolean {
    return this.repo.delete(systemId);
  }

  bulkUpdate(req: BulkUpdateRequest): { updated: number; systems: AISystem[] } {
    const updatedSystems: AISystem[] = [];
    for (const id of req.ids) {
      let result: AISystem | null = null;
      if (req.action === "mark_audited") {
        result = this.markAudited(id);
      } else if (req.action === "assign_owner") {
        result = this.updateSystem(id, { owner: req.owner?.trim() || null });
      } else if (req.action === "set_risk" && req.risk_level) {
        result = this.updateRisk(id, req.risk_level, req.eu_ai_act_category ?? req.risk_level);
      } else if (req.action === "set_status" && req.status) {
        result = this.updateSystem(id, {
          status: req.status,
          is_shadow: req.status === SystemStatus.SHADOW,
        });
      }
      if (result) {
        updatedSystems.push(result);
      }
    }
    return { updated: updatedSystems.length, systems: updatedSystems };
  }

  listSystems(shadowOnly = false, status?: SystemStatus): AISystem[] {
    let systems = shadowOnly ? this.repo.listShadow() : this.repo.listAll();
    if (status) {
      systems = systems.filter((s) => s.status === status);
    }
    return systems;
  }

  listPulses(): PulseReport[] {
    return this.repo.listPulses();
  }

  markAudited(systemId: string): AISystem | null {
    const system = this.repo.get(systemId);
    if (!system) {
      return null;
    }
    const wasShadow = system.is_shadow;
    markSystemAudited(system);
    if (wasShadow) {
      system.is_shadow = false;
      system.status = SystemStatus.UNDER_REVIEW;
    }
    return this.repo.upsert(system);
  }

  updateRisk(systemId: string, risk: RiskLevel, category?: string | null): AISystem | null {
    const system = this.repo.get(systemId);
    if (!system) {
      return null;
    }
    system.risk_level = risk;
    if (category) {
      system.eu_ai_act_category = category;
    }
    return this.repo.upsert(system);
  }

  ingestDiscovery(result: DiscoveryResult): [number, number] {
    let newCount = 0;
    let updated = 0;
    for (const sys of result.systems_found) {
      const before = this.repo.findByName(sys.name);
      this.register(sys);
      if (before) {
        updated += 1;
      } else {
        newCount += 1;
      }
    }
    return [newCount, updated];
  }

  private buildPulseReport(
    discoveries: DiscoveryResult[],
    newShadow: number,
    updated: number,
  ): PulseReport {
    const snap = this.snapshot();
    let health: PulseReport["inventory_health"] = "healthy";
    const recommendations: string[] = [];

    if (snap.shadow_count > 0) {
      health = "attention_required";
      recommendations.push(
        `${snap.shadow_count} shadow AI system(s) require registration and ownership assignment.`,
      );
    }
    if (snap.systems.some((s) => s.risk_level === RiskLevel.UNKNOWN)) {
      recommendations.push("Systems with UNKNOWN risk level need EU AI Act classification.");
    }
    if (snap.systems.some((s) => !s.owner)) {
      recommendations.push("Assign owners for all systems missing ownership metadata.");
    }
    if (snap.gaps.length > 0) {
      health = "gaps_present";
      recommendations.push(...snap.gaps);
    }

    const report: PulseReport = {
      pulse_id: randomUUID(),
      run_at: utcNowIso(),
      discoveries,
      new_shadow_systems: newShadow,
      updated_systems: updated,
      inventory_health: health,
      recommendations,
    };
    this.repo.savePulse(report);
    return report;
  }

  runContinuousPulse(options?: {
    include_code?: boolean;
    include_saas?: boolean;
    include_api?: boolean;
  }): PulseReport {
    const discoveries = this.detector.runPulse(options);
    let newShadow = 0;
    let updated = 0;
    for (const d of discoveries) {
      const [n, u] = this.ingestDiscovery(d);
      newShadow += n;
      updated += u;
    }
    return this.buildPulseReport(discoveries, newShadow, updated);
  }

  ingestCustomSignals(
    source: "code_scan" | "saas_scan" | "api_telemetry",
    signals: Array<CodeSignal | SaaSSignal | TelemetrySignal>,
  ): PulseReport {
    let result: DiscoveryResult;
    if (source === "code_scan") {
      result = this.detector.code.scan(signals as CodeSignal[]);
    } else if (source === "saas_scan") {
      result = this.detector.saas.scan(signals as SaaSSignal[]);
    } else {
      result = this.detector.api.scan(signals as TelemetrySignal[]);
    }
    const [newCount, updatedCount] = this.ingestDiscovery(result);
    return this.buildPulseReport([result], newCount, updatedCount);
  }

  snapshot(): InventorySnapshot {
    const systems = this.repo.listAll();
    const byRisk: Record<string, number> = {};
    const byStatus: Record<string, number> = {};
    const gaps: string[] = [];

    for (const s of systems) {
      byRisk[s.risk_level] = (byRisk[s.risk_level] ?? 0) + 1;
      byStatus[s.status] = (byStatus[s.status] ?? 0) + 1;
      if (!s.owner) {
        gaps.push(`Missing owner: ${s.name}`);
      }
      if (s.risk_level === RiskLevel.UNKNOWN) {
        gaps.push(`Unclassified risk: ${s.name}`);
      }
      if (!s.last_audited && s.status !== SystemStatus.DISCOVERED) {
        gaps.push(`Never audited: ${s.name}`);
      }
    }

    const auditReady =
      systems.length > 0 &&
      systems.every((s) => Boolean(s.owner)) &&
      systems.every((s) => s.risk_level !== RiskLevel.UNKNOWN) &&
      systems.every((s) => !s.is_shadow);

    return {
      generated_at: utcNowIso(),
      total_systems: systems.length,
      shadow_count: systems.filter((s) => s.is_shadow).length,
      embedded_count: systems.filter((s) => s.is_embedded).length,
      by_risk: byRisk,
      by_status: byStatus,
      systems,
      audit_ready: auditReady,
      gaps: gaps.slice(0, 20),
    };
  }

  exportAuditJson(): AuditExportPayload {
    const snap = this.snapshot();
    return {
      brand: "Cloud Dynasty · InventoryPulse AI",
      generated_at: snap.generated_at,
      audit_ready: snap.audit_ready,
      summary: {
        total_systems: snap.total_systems,
        shadow_count: snap.shadow_count,
        embedded_count: snap.embedded_count,
        by_risk: snap.by_risk,
        by_status: snap.by_status,
        gaps: snap.gaps,
      },
      systems: snap.systems.map((s) => toAuditDict(s)),
    };
  }

  exportAuditCsv(): string {
    const headers = [
      "ID",
      "Name",
      "Status",
      "Shadow AI",
      "Embedded SaaS",
      "Risk Level",
      "EU AI Act Category",
      "Owner",
      "Department",
      "Vendor",
      "Version",
      "Purpose",
      "Discovery Source",
      "Models Used",
      "Endpoints",
      "Data Categories",
      "Tags",
      "First Discovered",
      "Last Seen",
      "Last Audited",
      "Compliance Notes",
    ];
    const rows = this.repo.listAll().map((s) => [
      s.id,
      s.name,
      s.status,
      s.is_shadow ? "Yes" : "No",
      s.is_embedded ? "Yes" : "No",
      s.risk_level,
      s.eu_ai_act_category ?? "",
      s.owner ?? "",
      s.department ?? "",
      s.vendor ?? "",
      s.version ?? "",
      s.purpose ?? "",
      s.discovery_source,
      s.models_used.join("; "),
      s.endpoints.join("; "),
      s.data_categories.join("; "),
      s.tags.join("; "),
      s.first_discovered,
      s.last_seen,
      s.last_audited ?? "",
      s.compliance_notes ?? "",
    ]);
    return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\n");
  }

  importAuditJson(payload: unknown): { imported: number; updated: number } {
    const list = Array.isArray(payload)
      ? payload
      : payload && typeof payload === "object" && Array.isArray((payload as { systems?: unknown }).systems)
        ? (payload as { systems: unknown[] }).systems
        : [];
    let imported = 0;
    let updated = 0;
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const obj = raw as Record<string, unknown>;
      if (typeof obj.name !== "string" || !obj.name.trim()) continue;
      const existing = this.repo.findByName(obj.name);
      const sys = createAISystem({
        id: typeof obj.id === "string" && !existing ? obj.id : existing?.id,
        name: obj.name,
        description: typeof obj.description === "string" ? obj.description : null,
        owner: typeof obj.owner === "string" ? obj.owner : null,
        department: typeof obj.department === "string" ? obj.department : null,
        vendor: typeof obj.vendor === "string" ? obj.vendor : null,
        version: typeof obj.version === "string" ? obj.version : null,
        risk_level: isRiskLevel(obj.risk_level) ? obj.risk_level : RiskLevel.UNKNOWN,
        status: isSystemStatus(obj.status) ? obj.status : SystemStatus.DISCOVERED,
        discovery_source: isDiscoverySource(obj.discovery_source)
          ? obj.discovery_source
          : DiscoverySource.MANUAL,
        is_shadow: Boolean(obj.is_shadow ?? false),
        is_embedded: Boolean(obj.is_embedded ?? false),
        eu_ai_act_category:
          typeof obj.eu_ai_act_category === "string" ? obj.eu_ai_act_category : null,
        purpose: typeof obj.purpose === "string" ? obj.purpose : null,
        data_categories: Array.isArray(obj.data_categories)
          ? obj.data_categories.filter((x): x is string => typeof x === "string")
          : [],
        endpoints: Array.isArray(obj.endpoints)
          ? obj.endpoints.filter((x): x is string => typeof x === "string")
          : [],
        models_used: Array.isArray(obj.models_used)
          ? obj.models_used.filter((x): x is string => typeof x === "string")
          : [],
        last_seen: typeof obj.last_seen === "string" ? obj.last_seen : undefined,
        first_discovered:
          typeof obj.first_discovered === "string" ? obj.first_discovered : undefined,
        last_audited: typeof obj.last_audited === "string" ? obj.last_audited : null,
        evidence: Array.isArray(obj.evidence)
          ? obj.evidence.filter((x): x is string => typeof x === "string")
          : [],
        tags: Array.isArray(obj.tags)
          ? obj.tags.filter((x): x is string => typeof x === "string")
          : [],
        compliance_notes: typeof obj.compliance_notes === "string" ? obj.compliance_notes : null,
      });
      this.repo.upsert(sys);
      if (existing) {
        updated += 1;
      } else {
        imported += 1;
      }
    }
    return { imported, updated };
  }
}
