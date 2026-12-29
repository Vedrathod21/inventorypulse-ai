import { InventoryDatabase } from "./db/database.js";
import type { AISystem, DiscoverySource, PulseReport, RiskLevel, SystemStatus } from "./models.js";

interface SystemRow {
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
  is_shadow: number;
  is_embedded: number;
  eu_ai_act_category: string | null;
  purpose: string | null;
  data_categories_json: string;
  endpoints_json: string;
  models_used_json: string;
  first_discovered: string;
  last_seen: string;
  last_audited: string | null;
  evidence_json: string;
  tags_json: string;
  compliance_notes: string | null;
  metadata_json: string;
}

function parseJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function rowToSystem(row: SystemRow): AISystem {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    owner: row.owner,
    department: row.department,
    vendor: row.vendor,
    version: row.version,
    risk_level: row.risk_level as RiskLevel,
    status: row.status as SystemStatus,
    discovery_source: row.discovery_source as DiscoverySource,
    is_shadow: row.is_shadow === 1,
    is_embedded: row.is_embedded === 1,
    eu_ai_act_category: row.eu_ai_act_category,
    purpose: row.purpose,
    data_categories: parseJsonArray(row.data_categories_json),
    endpoints: parseJsonArray(row.endpoints_json),
    models_used: parseJsonArray(row.models_used_json),
    first_discovered: row.first_discovered,
    last_seen: row.last_seen,
    last_audited: row.last_audited,
    evidence: parseJsonArray(row.evidence_json),
    tags: parseJsonArray(row.tags_json),
    compliance_notes: row.compliance_notes,
    metadata: parseJsonObject(row.metadata_json),
  };
}

/**
 * Relational persistence layer backed by Node 22 built-in SQLite (WAL mode)
 * with versioned SQL schema migrations.
 */
export class InventoryRepository {
  readonly db: InventoryDatabase;

  constructor(db?: InventoryDatabase) {
    this.db = db ?? new InventoryDatabase(":memory:");
  }

  upsert(system: AISystem): AISystem {
    const nameLower = system.name.trim().toLowerCase();
    this.db.sqlite
      .prepare(
        `INSERT INTO ai_systems (
          id, name, name_lower, description, owner, department, vendor, version,
          risk_level, status, discovery_source, is_shadow, is_embedded,
          eu_ai_act_category, purpose, data_categories_json, endpoints_json,
          models_used_json, first_discovered, last_seen, last_audited,
          evidence_json, tags_json, compliance_notes, metadata_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          name_lower = excluded.name_lower,
          description = excluded.description,
          owner = excluded.owner,
          department = excluded.department,
          vendor = excluded.vendor,
          version = excluded.version,
          risk_level = excluded.risk_level,
          status = excluded.status,
          discovery_source = excluded.discovery_source,
          is_shadow = excluded.is_shadow,
          is_embedded = excluded.is_embedded,
          eu_ai_act_category = excluded.eu_ai_act_category,
          purpose = excluded.purpose,
          data_categories_json = excluded.data_categories_json,
          endpoints_json = excluded.endpoints_json,
          models_used_json = excluded.models_used_json,
          first_discovered = excluded.first_discovered,
          last_seen = excluded.last_seen,
          last_audited = excluded.last_audited,
          evidence_json = excluded.evidence_json,
          tags_json = excluded.tags_json,
          compliance_notes = excluded.compliance_notes,
          metadata_json = excluded.metadata_json`,
      )
      .run(
        system.id,
        system.name,
        nameLower,
        system.description,
        system.owner,
        system.department,
        system.vendor,
        system.version,
        system.risk_level,
        system.status,
        system.discovery_source,
        system.is_shadow ? 1 : 0,
        system.is_embedded ? 1 : 0,
        system.eu_ai_act_category,
        system.purpose,
        JSON.stringify(system.data_categories ?? []),
        JSON.stringify(system.endpoints ?? []),
        JSON.stringify(system.models_used ?? []),
        system.first_discovered,
        system.last_seen,
        system.last_audited,
        JSON.stringify(system.evidence ?? []),
        JSON.stringify(system.tags ?? []),
        system.compliance_notes,
        JSON.stringify(system.metadata ?? {}),
      );
    return this.get(system.id)!;
  }

  get(systemId: string): AISystem | null {
    const row = this.db.sqlite
      .prepare("SELECT * FROM ai_systems WHERE id = ?")
      .get(systemId) as SystemRow | undefined;
    return row ? rowToSystem(row) : null;
  }

  findByName(name: string): AISystem | null {
    const row = this.db.sqlite
      .prepare("SELECT * FROM ai_systems WHERE name_lower = ?")
      .get(name.trim().toLowerCase()) as SystemRow | undefined;
    return row ? rowToSystem(row) : null;
  }

  listAll(): AISystem[] {
    const rows = this.db.sqlite
      .prepare("SELECT * FROM ai_systems ORDER BY last_seen DESC")
      .all() as unknown as SystemRow[];
    return rows.map(rowToSystem);
  }

  listShadow(): AISystem[] {
    const rows = this.db.sqlite
      .prepare("SELECT * FROM ai_systems WHERE is_shadow = 1 ORDER BY last_seen DESC")
      .all() as unknown as SystemRow[];
    return rows.map(rowToSystem);
  }

  delete(systemId: string): boolean {
    const result = this.db.sqlite
      .prepare("DELETE FROM ai_systems WHERE id = ?")
      .run(systemId);
    return Number(result.changes) > 0;
  }

  count(): number {
    const row = this.db.sqlite
      .prepare("SELECT COUNT(*) AS cnt FROM ai_systems")
      .get() as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  savePulse(report: PulseReport): void {
    this.db.sqlite
      .prepare(
        `INSERT INTO pulse_reports (pulse_id, run_at, inventory_health, new_shadow_systems, updated_systems, payload_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(pulse_id) DO UPDATE SET
           run_at = excluded.run_at,
           inventory_health = excluded.inventory_health,
           new_shadow_systems = excluded.new_shadow_systems,
           updated_systems = excluded.updated_systems,
           payload_json = excluded.payload_json`,
      )
      .run(
        report.pulse_id,
        report.run_at,
        report.inventory_health,
        report.new_shadow_systems,
        report.updated_systems,
        JSON.stringify(report),
      );
    // Keep most recent 50 pulses
    this.db.sqlite.exec(`
      DELETE FROM pulse_reports WHERE pulse_id NOT IN (
        SELECT pulse_id FROM pulse_reports ORDER BY run_at DESC LIMIT 50
      );
    `);
  }

  listPulses(limit = 50): PulseReport[] {
    const rows = this.db.sqlite
      .prepare("SELECT payload_json FROM pulse_reports ORDER BY run_at DESC LIMIT ?")
      .all(limit) as Array<{ payload_json: string }>;
    const results: PulseReport[] = [];
    for (const r of rows) {
      try {
        results.push(JSON.parse(r.payload_json) as PulseReport);
      } catch {
        // Ignore malformed row
      }
    }
    return results;
  }
}
