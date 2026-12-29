import { randomUUID } from "node:crypto";
import { ShadowAIDetector } from "./discovery.js";
import {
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
import { InventoryRepository } from "./repository.js";

function uniqueStrings(items: string[]): string[] {
  return Array.from(new Set(items));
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

  listSystems(shadowOnly = false, status?: SystemStatus): AISystem[] {
    let systems = shadowOnly ? this.repo.listShadow() : this.repo.listAll();
    if (status) {
      systems = systems.filter((s) => s.status === status);
    }
    return systems;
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

    return {
      pulse_id: randomUUID(),
      run_at: utcNowIso(),
      discoveries,
      new_shadow_systems: newShadow,
      updated_systems: updated,
      inventory_health: health,
      recommendations,
    };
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
}
