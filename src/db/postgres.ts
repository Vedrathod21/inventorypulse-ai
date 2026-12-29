import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import type { InventoryDatabase } from "./database.js";

const { Pool } = pg;

export class PostgresNotConfiguredError extends Error {
  readonly status = 503;

  constructor(message: string) {
    super(message);
    this.name = "PostgresNotConfiguredError";
  }
}

export interface PostgresStatus {
  active_runtime_engine: "sqlite_wal";
  postgres_configured: boolean;
  postgres_host: string | null;
  postgres_database: string | null;
  ssl_enabled: boolean;
  reference_migration: string;
  setup_hint: string;
}

export interface PostgresVerifyResult {
  connected: boolean;
  server_version: string;
  database: string;
  migrations_applied: number;
  verified_at: string;
}

export interface PostgresSyncResult {
  synced: true;
  database: string;
  migrations_applied: number;
  table_counts: Record<string, number>;
  total_rows: number;
  synced_at: string;
}

const REFERENCE_SQL_PATH = path.resolve(process.cwd(), "db/migrations/postgres/001_schema.sql");

function parseSafePgInfo(rawUrl: string): {
  host: string | null;
  database: string | null;
  sslEnabled: boolean;
} {
  try {
    const u = new URL(rawUrl);
    const sslMode = (process.env.PGSSLMODE ?? u.searchParams.get("sslmode") ?? "").toLowerCase();
    const sslEnabled =
      process.env.DATABASE_SSL === "true" ||
      (sslMode !== "" && sslMode !== "disable");
    return {
      host: u.hostname || null,
      database: u.pathname.replace(/^\/+/, "") || null,
      sslEnabled,
    };
  } catch {
    return { host: null, database: null, sslEnabled: false };
  }
}

export function getPostgresStatus(): PostgresStatus {
  const rawUrl = process.env.DATABASE_URL?.trim() ?? "";
  if (!rawUrl) {
    return {
      active_runtime_engine: "sqlite_wal",
      postgres_configured: false,
      postgres_host: null,
      postgres_database: null,
      ssl_enabled: false,
      reference_migration: "db/migrations/postgres/001_schema.sql",
      setup_hint:
        "Set DATABASE_URL (postgres://...) in server environment variables to verify connectivity and sync SQLite records into PostgreSQL.",
    };
  }
  const info = parseSafePgInfo(rawUrl);
  return {
    active_runtime_engine: "sqlite_wal",
    postgres_configured: true,
    postgres_host: info.host,
    postgres_database: info.database,
    ssl_enabled: info.sslEnabled,
    reference_migration: "db/migrations/postgres/001_schema.sql",
    setup_hint: "PostgreSQL URL configured. Use Verify Connection or Sync SQLite → PostgreSQL.",
  };
}

function createPoolFromEnv(): pg.Pool {
  const rawUrl = process.env.DATABASE_URL?.trim() ?? "";
  if (!rawUrl) {
    throw new PostgresNotConfiguredError(
      "PostgreSQL is not configured. Set DATABASE_URL in server environment variables (never commit credentials).",
    );
  }
  const info = parseSafePgInfo(rawUrl);
  return new Pool({
    connectionString: rawUrl,
    max: 4,
    connectionTimeoutMillis: 8_000,
    idleTimeoutMillis: 10_000,
    ssl: info.sslEnabled ? { rejectUnauthorized: process.env.PGSSL_REJECT_UNAUTHORIZED !== "false" } : undefined,
  });
}

function parseJsonSafe<T>(val: unknown, fallback: T): T {
  if (typeof val !== "string" || !val.trim()) return fallback;
  try {
    return JSON.parse(val) as T;
  } catch {
    return fallback;
  }
}

export async function verifyPostgresConnection(options?: {
  applySchema?: boolean;
}): Promise<PostgresVerifyResult> {
  const pool = createPoolFromEnv();
  try {
    const client = await pool.connect();
    try {
      if (options?.applySchema && fs.existsSync(REFERENCE_SQL_PATH)) {
        const ddl = fs.readFileSync(REFERENCE_SQL_PATH, "utf8");
        await client.query(ddl);
      }

      const verRes = await client.query<{ version: string; db: string }>(
        "SELECT version() AS version, current_database() AS db",
      );
      let migCount = 0;
      try {
        const migRes = await client.query<{ cnt: string }>("SELECT COUNT(*)::text AS cnt FROM schema_migrations");
        migCount = Number.parseInt(migRes.rows[0]?.cnt ?? "0", 10);
      } catch {
        migCount = 0;
      }

      return {
        connected: true,
        server_version: (verRes.rows[0]?.version ?? "PostgreSQL").split(",")[0],
        database: verRes.rows[0]?.db ?? "unknown",
        migrations_applied: migCount,
        verified_at: new Date().toISOString(),
      };
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

export async function syncSqliteToPostgres(sqliteDb: InventoryDatabase): Promise<PostgresSyncResult> {
  const pool = createPoolFromEnv();
  const tableCounts: Record<string, number> = {};

  try {
    const client = await pool.connect();
    try {
      if (!fs.existsSync(REFERENCE_SQL_PATH)) {
        throw new Error("PostgreSQL schema migration file db/migrations/postgres/001_schema.sql is missing.");
      }
      const ddl = fs.readFileSync(REFERENCE_SQL_PATH, "utf8");
      await client.query(ddl);

      await client.query("BEGIN");
      try {
        // 1. ai_systems
        const systems = sqliteDb.sqlite.prepare("SELECT * FROM ai_systems").all() as Array<Record<string, unknown>>;
        for (const r of systems) {
          await client.query(
            `INSERT INTO ai_systems (
              id, name, name_lower, description, owner, department, vendor, version,
              risk_level, status, discovery_source, is_shadow, is_embedded,
              eu_ai_act_category, purpose, data_categories_json, endpoints_json,
              models_used_json, first_discovered, last_seen, last_audited,
              evidence_json, tags_json, compliance_notes, metadata_json
            ) VALUES (
              $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17::jsonb,$18::jsonb,$19,$20,$21,$22::jsonb,$23::jsonb,$24,$25::jsonb
            )
            ON CONFLICT (id) DO UPDATE SET
              name = EXCLUDED.name,
              description = EXCLUDED.description,
              owner = EXCLUDED.owner,
              department = EXCLUDED.department,
              vendor = EXCLUDED.vendor,
              version = EXCLUDED.version,
              risk_level = EXCLUDED.risk_level,
              status = EXCLUDED.status,
              discovery_source = EXCLUDED.discovery_source,
              is_shadow = EXCLUDED.is_shadow,
              is_embedded = EXCLUDED.is_embedded,
              eu_ai_act_category = EXCLUDED.eu_ai_act_category,
              purpose = EXCLUDED.purpose,
              data_categories_json = EXCLUDED.data_categories_json,
              endpoints_json = EXCLUDED.endpoints_json,
              models_used_json = EXCLUDED.models_used_json,
              last_seen = EXCLUDED.last_seen,
              last_audited = EXCLUDED.last_audited,
              evidence_json = EXCLUDED.evidence_json,
              tags_json = EXCLUDED.tags_json,
              compliance_notes = EXCLUDED.compliance_notes,
              metadata_json = EXCLUDED.metadata_json`,
            [
              r.id,
              r.name,
              r.name_lower,
              r.description ?? null,
              r.owner ?? null,
              r.department ?? null,
              r.vendor ?? null,
              r.version ?? null,
              r.risk_level,
              r.status,
              r.discovery_source,
              Number(r.is_shadow) === 1,
              Number(r.is_embedded) === 1,
              r.eu_ai_act_category ?? null,
              r.purpose ?? null,
              JSON.stringify(parseJsonSafe(r.data_categories_json, [])),
              JSON.stringify(parseJsonSafe(r.endpoints_json, [])),
              JSON.stringify(parseJsonSafe(r.models_used_json, [])),
              r.first_discovered,
              r.last_seen,
              r.last_audited ?? null,
              JSON.stringify(parseJsonSafe(r.evidence_json, [])),
              JSON.stringify(parseJsonSafe(r.tags_json, [])),
              r.compliance_notes ?? null,
              JSON.stringify(parseJsonSafe(r.metadata_json, {})),
            ],
          );
        }
        tableCounts.ai_systems = systems.length;

        // 2. pulse_reports
        const pulses = sqliteDb.sqlite.prepare("SELECT * FROM pulse_reports").all() as Array<Record<string, unknown>>;
        for (const r of pulses) {
          await client.query(
            `INSERT INTO pulse_reports (pulse_id, run_at, inventory_health, new_shadow_systems, updated_systems, payload_json)
             VALUES ($1,$2,$3,$4,$5,$6::jsonb)
             ON CONFLICT (pulse_id) DO UPDATE SET
               inventory_health = EXCLUDED.inventory_health,
               new_shadow_systems = EXCLUDED.new_shadow_systems,
               updated_systems = EXCLUDED.updated_systems,
               payload_json = EXCLUDED.payload_json`,
            [
              r.pulse_id,
              r.run_at,
              r.inventory_health,
              Number(r.new_shadow_systems ?? 0),
              Number(r.updated_systems ?? 0),
              JSON.stringify(parseJsonSafe(r.payload_json, {})),
            ],
          );
        }
        tableCounts.pulse_reports = pulses.length;

        // 3. connector_runs
        const runs = sqliteDb.sqlite.prepare("SELECT * FROM connector_runs").all() as Array<Record<string, unknown>>;
        for (const r of runs) {
          await client.query(
            `INSERT INTO connector_runs (connector_id, last_run_at)
             VALUES ($1,$2)
             ON CONFLICT (connector_id) DO UPDATE SET last_run_at = EXCLUDED.last_run_at`,
            [r.connector_id, r.last_run_at],
          );
        }
        tableCounts.connector_runs = runs.length;

        // 4. vendors
        const vendors = sqliteDb.sqlite.prepare("SELECT * FROM vendors").all() as Array<Record<string, unknown>>;
        for (const r of vendors) {
          await client.query(
            `INSERT INTO vendors (id, name, name_lower, ai_provider_type, approval_status, risk_tier, dpa_status, training_opt_out, security_notes, last_reviewed, next_review_due, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
             ON CONFLICT (id) DO UPDATE SET
               name = EXCLUDED.name,
               ai_provider_type = EXCLUDED.ai_provider_type,
               approval_status = EXCLUDED.approval_status,
               risk_tier = EXCLUDED.risk_tier,
               dpa_status = EXCLUDED.dpa_status,
               training_opt_out = EXCLUDED.training_opt_out,
               security_notes = EXCLUDED.security_notes,
               last_reviewed = EXCLUDED.last_reviewed,
               next_review_due = EXCLUDED.next_review_due,
               updated_at = EXCLUDED.updated_at`,
            [
              r.id, r.name, r.name_lower, r.ai_provider_type, r.approval_status, r.risk_tier,
              r.dpa_status, r.training_opt_out, r.security_notes ?? null,
              r.last_reviewed ?? null, r.next_review_due ?? null, r.updated_at,
            ],
          );
        }
        tableCounts.vendors = vendors.length;

        // 5. incidents
        const incidents = sqliteDb.sqlite.prepare("SELECT * FROM incidents").all() as Array<Record<string, unknown>>;
        for (const r of incidents) {
          await client.query(
            `INSERT INTO incidents (id, title, category, severity, status, affected_system_ids_json, affected_system_names_json, source, description, remediation_plan, reporter, created_at, updated_at, timeline_json)
             VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10,$11,$12,$13,$14::jsonb)
             ON CONFLICT (id) DO UPDATE SET
               title = EXCLUDED.title,
               severity = EXCLUDED.severity,
               status = EXCLUDED.status,
               remediation_plan = EXCLUDED.remediation_plan,
               updated_at = EXCLUDED.updated_at,
               timeline_json = EXCLUDED.timeline_json`,
            [
              r.id, r.title, r.category, r.severity, r.status,
              JSON.stringify(parseJsonSafe(r.affected_system_ids_json, [])),
              JSON.stringify(parseJsonSafe(r.affected_system_names_json, [])),
              r.source ?? "manual_registration", r.description, r.remediation_plan ?? null,
              r.reporter, r.created_at, r.updated_at,
              JSON.stringify(parseJsonSafe(r.timeline_json, [])),
            ],
          );
        }
        tableCounts.incidents = incidents.length;

        // 6. governance_decisions
        const decisions = sqliteDb.sqlite.prepare("SELECT * FROM governance_decisions").all() as Array<Record<string, unknown>>;
        for (const r of decisions) {
          await client.query(
            `INSERT INTO governance_decisions (id, system_id, system_name, decision, reviewer, rationale, review_due, decided_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
             ON CONFLICT (id) DO NOTHING`,
            [r.id, r.system_id, r.system_name, r.decision, r.reviewer, r.rationale, r.review_due ?? null, r.decided_at],
          );
        }
        tableCounts.governance_decisions = decisions.length;

        // 7. audit_log
        const logs = sqliteDb.sqlite.prepare("SELECT * FROM audit_log").all() as Array<Record<string, unknown>>;
        for (const r of logs) {
          await client.query(
            `INSERT INTO audit_log (id, timestamp, actor, action, entity_type, entity_id, entity_name, summary)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
             ON CONFLICT (id) DO NOTHING`,
            [r.id, r.timestamp, r.actor, r.action, r.entity_type, r.entity_id ?? null, r.entity_name ?? null, r.summary],
          );
        }
        tableCounts.audit_log = logs.length;

        // 8. governance_policies
        const pols = sqliteDb.sqlite.prepare("SELECT * FROM governance_policies").all() as Array<Record<string, unknown>>;
        for (const r of pols) {
          await client.query(
            `INSERT INTO governance_policies (id, code, title, description, rule_type, severity, enabled, threshold_days, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
             ON CONFLICT (id) DO UPDATE SET
               title = EXCLUDED.title,
               description = EXCLUDED.description,
               severity = EXCLUDED.severity,
               enabled = EXCLUDED.enabled,
               threshold_days = EXCLUDED.threshold_days,
               updated_at = EXCLUDED.updated_at`,
            [r.id, r.code, r.title, r.description, r.rule_type, r.severity, Number(r.enabled) === 1, r.threshold_days ?? null, r.updated_at],
          );
        }
        tableCounts.governance_policies = pols.length;

        // 9. scan_schedule
        const scheds = sqliteDb.sqlite.prepare("SELECT * FROM scan_schedule").all() as Array<Record<string, unknown>>;
        for (const r of scheds) {
          await client.query(
            `INSERT INTO scan_schedule (id, enabled, frequency_minutes, include_code, include_saas, include_api, stale_audit_days, last_run_at, last_status, last_error, next_run_at, retry_count, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
             ON CONFLICT (id) DO UPDATE SET
               enabled = EXCLUDED.enabled,
               frequency_minutes = EXCLUDED.frequency_minutes,
               include_code = EXCLUDED.include_code,
               include_saas = EXCLUDED.include_saas,
               include_api = EXCLUDED.include_api,
               stale_audit_days = EXCLUDED.stale_audit_days,
               last_run_at = EXCLUDED.last_run_at,
               last_status = EXCLUDED.last_status,
               last_error = EXCLUDED.last_error,
               next_run_at = EXCLUDED.next_run_at,
               retry_count = EXCLUDED.retry_count,
               updated_at = EXCLUDED.updated_at`,
            [
              r.id, Number(r.enabled) === 1, Number(r.frequency_minutes ?? 60),
              Number(r.include_code) === 1, Number(r.include_saas) === 1, Number(r.include_api) === 1,
              Number(r.stale_audit_days ?? 90), r.last_run_at ?? null, r.last_status ?? "idle",
              r.last_error ?? null, r.next_run_at ?? null, Number(r.retry_count ?? 0), r.updated_at,
            ],
          );
        }
        tableCounts.scan_schedule = scheds.length;

        // 10. monitoring_alerts
        const alerts = sqliteDb.sqlite.prepare("SELECT * FROM monitoring_alerts").all() as Array<Record<string, unknown>>;
        for (const r of alerts) {
          await client.query(
            `INSERT INTO monitoring_alerts (id, alert_key, category, severity, title, detail, status, affected_count, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
             ON CONFLICT (alert_key) DO UPDATE SET
               severity = EXCLUDED.severity,
               title = EXCLUDED.title,
               detail = EXCLUDED.detail,
               status = EXCLUDED.status,
               affected_count = EXCLUDED.affected_count,
               updated_at = EXCLUDED.updated_at`,
            [r.id, r.alert_key, r.category, r.severity, r.title, r.detail, r.status, Number(r.affected_count ?? 0), r.created_at, r.updated_at],
          );
        }
        tableCounts.monitoring_alerts = alerts.length;

        // 11. system_change_history
        const historyRows = sqliteDb.sqlite.prepare("SELECT * FROM system_change_history").all() as Array<Record<string, unknown>>;
        for (const r of historyRows) {
          await client.query(
            `INSERT INTO system_change_history (id, system_id, system_name, change_type, actor, summary, changes_json, changed_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
             ON CONFLICT (id) DO NOTHING`,
            [
              r.id, r.system_id, r.system_name, r.change_type, r.actor, r.summary,
              JSON.stringify(parseJsonSafe(r.changes_json, {})), r.changed_at,
            ],
          );
        }
        tableCounts.system_change_history = historyRows.length;

        // 12. export_history
        const exportsRows = sqliteDb.sqlite.prepare("SELECT * FROM export_history").all() as Array<Record<string, unknown>>;
        for (const r of exportsRows) {
          await client.query(
            `INSERT INTO export_history (id, format, report_version, actor, record_count, filter_summary, checksum_sha256, exported_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
             ON CONFLICT (id) DO NOTHING`,
            [
              r.id, r.format, r.report_version, r.actor, Number(r.record_count ?? 0),
              r.filter_summary ?? null, r.checksum_sha256, r.exported_at,
            ],
          );
        }
        tableCounts.export_history = exportsRows.length;

        // 13. compliance_assessments
        const qRows = sqliteDb.sqlite.prepare("SELECT * FROM compliance_assessments").all() as Array<Record<string, unknown>>;
        for (const r of qRows) {
          await client.query(
            `INSERT INTO compliance_assessments (id, framework_id, question_id, question_text, response, owner, evidence_note, updated_by, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
             ON CONFLICT (framework_id, question_id) DO UPDATE SET
               question_text = EXCLUDED.question_text,
               response = EXCLUDED.response,
               owner = EXCLUDED.owner,
               evidence_note = EXCLUDED.evidence_note,
               updated_by = EXCLUDED.updated_by,
               updated_at = EXCLUDED.updated_at`,
            [
              r.id, r.framework_id, r.question_id, r.question_text, r.response,
              r.owner ?? null, r.evidence_note ?? null, r.updated_by, r.updated_at,
            ],
          );
        }
        tableCounts.compliance_assessments = qRows.length;

        // 14. evidence_attachments
        const evRows = sqliteDb.sqlite.prepare("SELECT * FROM evidence_attachments").all() as Array<Record<string, unknown>>;
        for (const r of evRows) {
          await client.query(
            `INSERT INTO evidence_attachments (id, entity_type, entity_id, title, reference_type, reference_value, notes, added_by, created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
             ON CONFLICT (id) DO NOTHING`,
            [
              r.id, r.entity_type, r.entity_id, r.title, r.reference_type,
              r.reference_value, r.notes ?? null, r.added_by, r.created_at,
            ],
          );
        }
        tableCounts.evidence_attachments = evRows.length;

        // 15. organization_settings
        const orgRows = sqliteDb.sqlite.prepare("SELECT * FROM organization_settings").all() as Array<Record<string, unknown>>;
        for (const r of orgRows) {
          await client.query(
            `INSERT INTO organization_settings (id, organization_name, default_framework_id, default_review_days, audit_retention_days, ai_officer_contact, environment_label, updated_by, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
             ON CONFLICT (id) DO UPDATE SET
               organization_name = EXCLUDED.organization_name,
               default_framework_id = EXCLUDED.default_framework_id,
               default_review_days = EXCLUDED.default_review_days,
               audit_retention_days = EXCLUDED.audit_retention_days,
               ai_officer_contact = EXCLUDED.ai_officer_contact,
               environment_label = EXCLUDED.environment_label,
               updated_by = EXCLUDED.updated_by,
               updated_at = EXCLUDED.updated_at`,
            [
              r.id, r.organization_name, r.default_framework_id,
              Number(r.default_review_days ?? 90), Number(r.audit_retention_days ?? 365),
              r.ai_officer_contact ?? null, r.environment_label ?? "development",
              r.updated_by ?? "system", r.updated_at,
            ],
          );
        }
        tableCounts.organization_settings = orgRows.length;

        await client.query("COMMIT");
      } catch (txErr) {
        await client.query("ROLLBACK");
        throw txErr;
      }

      const dbRes = await client.query<{ db: string; migs: string }>(
        "SELECT current_database() AS db, (SELECT COUNT(*)::text FROM schema_migrations) AS migs",
      );
      const totalRows = Object.values(tableCounts).reduce((s, n) => s + n, 0);

      return {
        synced: true,
        database: dbRes.rows[0]?.db ?? "unknown",
        migrations_applied: Number.parseInt(dbRes.rows[0]?.migs ?? "0", 10),
        table_counts: tableCounts,
        total_rows: totalRows,
        synced_at: new Date().toISOString(),
      };
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

function sqlText(val: unknown): string {
  if (val === null || val === undefined) return "NULL";
  const cleaned = String(val).replace(/\0/g, "").replace(/'/g, "''");
  return `'${cleaned}'`;
}

function sqlBool(val: unknown): string {
  return Number(val) === 1 || val === true ? "TRUE" : "FALSE";
}

function sqlInt(val: unknown, nullable = false, fallback = 0): string {
  if ((val === null || val === undefined) && nullable) return "NULL";
  const n = Number(val);
  return Number.isFinite(n) ? String(Math.trunc(n)) : String(fallback);
}

function sqlJsonb(val: unknown, fallback: unknown): string {
  const parsed = parseJsonSafe(val, fallback);
  return `${sqlText(JSON.stringify(parsed))}::jsonb`;
}

export function generatePostgresSqlDump(sqliteDb: InventoryDatabase): string {
  const lines: string[] = [
    "-- InventoryPulse AI · Portable PostgreSQL Schema + Data Dump",
    `-- Generated at: ${new Date().toISOString()}`,
    "SET standard_conforming_strings = on;",
    "",
  ];

  if (fs.existsSync(REFERENCE_SQL_PATH)) {
    lines.push(fs.readFileSync(REFERENCE_SQL_PATH, "utf8").trim());
    lines.push("");
  }

  lines.push("BEGIN;");
  lines.push("");

  const systems = sqliteDb.sqlite.prepare("SELECT * FROM ai_systems").all() as Array<Record<string, unknown>>;
  for (const r of systems) {
    lines.push(
      `INSERT INTO ai_systems (id, name, name_lower, description, owner, department, vendor, version, risk_level, status, discovery_source, is_shadow, is_embedded, eu_ai_act_category, purpose, data_categories_json, endpoints_json, models_used_json, first_discovered, last_seen, last_audited, evidence_json, tags_json, compliance_notes, metadata_json) VALUES (${[
        sqlText(r.id), sqlText(r.name), sqlText(r.name_lower), sqlText(r.description ?? null),
        sqlText(r.owner ?? null), sqlText(r.department ?? null), sqlText(r.vendor ?? null), sqlText(r.version ?? null),
        sqlText(r.risk_level), sqlText(r.status), sqlText(r.discovery_source),
        sqlBool(r.is_shadow), sqlBool(r.is_embedded), sqlText(r.eu_ai_act_category ?? null), sqlText(r.purpose ?? null),
        sqlJsonb(r.data_categories_json, []), sqlJsonb(r.endpoints_json, []), sqlJsonb(r.models_used_json, []),
        sqlText(r.first_discovered), sqlText(r.last_seen), sqlText(r.last_audited ?? null),
        sqlJsonb(r.evidence_json, []), sqlJsonb(r.tags_json, []), sqlText(r.compliance_notes ?? null),
        sqlJsonb(r.metadata_json, {}),
      ].join(", ")}) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, owner = EXCLUDED.owner, department = EXCLUDED.department, vendor = EXCLUDED.vendor, risk_level = EXCLUDED.risk_level, status = EXCLUDED.status, is_shadow = EXCLUDED.is_shadow, last_seen = EXCLUDED.last_seen, last_audited = EXCLUDED.last_audited, metadata_json = EXCLUDED.metadata_json;`,
    );
  }

  const pulses = sqliteDb.sqlite.prepare("SELECT * FROM pulse_reports").all() as Array<Record<string, unknown>>;
  for (const r of pulses) {
    lines.push(
      `INSERT INTO pulse_reports (pulse_id, run_at, inventory_health, new_shadow_systems, updated_systems, payload_json) VALUES (${[
        sqlText(r.pulse_id), sqlText(r.run_at), sqlText(r.inventory_health),
        sqlInt(r.new_shadow_systems), sqlInt(r.updated_systems), sqlJsonb(r.payload_json, {}),
      ].join(", ")}) ON CONFLICT (pulse_id) DO NOTHING;`,
    );
  }

  const runs = sqliteDb.sqlite.prepare("SELECT * FROM connector_runs").all() as Array<Record<string, unknown>>;
  for (const r of runs) {
    lines.push(
      `INSERT INTO connector_runs (connector_id, last_run_at) VALUES (${sqlText(r.connector_id)}, ${sqlText(r.last_run_at)}) ON CONFLICT (connector_id) DO UPDATE SET last_run_at = EXCLUDED.last_run_at;`,
    );
  }

  const vendors = sqliteDb.sqlite.prepare("SELECT * FROM vendors").all() as Array<Record<string, unknown>>;
  for (const r of vendors) {
    lines.push(
      `INSERT INTO vendors (id, name, name_lower, ai_provider_type, approval_status, risk_tier, dpa_status, training_opt_out, security_notes, last_reviewed, next_review_due, updated_at) VALUES (${[
        sqlText(r.id), sqlText(r.name), sqlText(r.name_lower), sqlText(r.ai_provider_type),
        sqlText(r.approval_status), sqlText(r.risk_tier), sqlText(r.dpa_status), sqlText(r.training_opt_out),
        sqlText(r.security_notes ?? null), sqlText(r.last_reviewed ?? null), sqlText(r.next_review_due ?? null), sqlText(r.updated_at),
      ].join(", ")}) ON CONFLICT (id) DO UPDATE SET approval_status = EXCLUDED.approval_status, risk_tier = EXCLUDED.risk_tier, dpa_status = EXCLUDED.dpa_status, updated_at = EXCLUDED.updated_at;`,
    );
  }

  const incidents = sqliteDb.sqlite.prepare("SELECT * FROM incidents").all() as Array<Record<string, unknown>>;
  for (const r of incidents) {
    lines.push(
      `INSERT INTO incidents (id, title, category, severity, status, affected_system_ids_json, affected_system_names_json, source, description, remediation_plan, reporter, created_at, updated_at, timeline_json) VALUES (${[
        sqlText(r.id), sqlText(r.title), sqlText(r.category), sqlText(r.severity), sqlText(r.status),
        sqlJsonb(r.affected_system_ids_json, []), sqlJsonb(r.affected_system_names_json, []),
        sqlText(r.source ?? "manual_registration"), sqlText(r.description), sqlText(r.remediation_plan ?? null),
        sqlText(r.reporter), sqlText(r.created_at), sqlText(r.updated_at), sqlJsonb(r.timeline_json, []),
      ].join(", ")}) ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, remediation_plan = EXCLUDED.remediation_plan, updated_at = EXCLUDED.updated_at, timeline_json = EXCLUDED.timeline_json;`,
    );
  }

  const decisions = sqliteDb.sqlite.prepare("SELECT * FROM governance_decisions").all() as Array<Record<string, unknown>>;
  for (const r of decisions) {
    lines.push(
      `INSERT INTO governance_decisions (id, system_id, system_name, decision, reviewer, rationale, review_due, decided_at) VALUES (${[
        sqlText(r.id), sqlText(r.system_id), sqlText(r.system_name), sqlText(r.decision),
        sqlText(r.reviewer), sqlText(r.rationale), sqlText(r.review_due ?? null), sqlText(r.decided_at),
      ].join(", ")}) ON CONFLICT (id) DO NOTHING;`,
    );
  }

  const logs = sqliteDb.sqlite.prepare("SELECT * FROM audit_log").all() as Array<Record<string, unknown>>;
  for (const r of logs) {
    lines.push(
      `INSERT INTO audit_log (id, timestamp, actor, action, entity_type, entity_id, entity_name, summary) VALUES (${[
        sqlText(r.id), sqlText(r.timestamp), sqlText(r.actor), sqlText(r.action),
        sqlText(r.entity_type), sqlText(r.entity_id ?? null), sqlText(r.entity_name ?? null), sqlText(r.summary),
      ].join(", ")}) ON CONFLICT (id) DO NOTHING;`,
    );
  }

  const pols = sqliteDb.sqlite.prepare("SELECT * FROM governance_policies").all() as Array<Record<string, unknown>>;
  for (const r of pols) {
    lines.push(
      `INSERT INTO governance_policies (id, code, title, description, rule_type, severity, enabled, threshold_days, updated_at) VALUES (${[
        sqlText(r.id), sqlText(r.code), sqlText(r.title), sqlText(r.description),
        sqlText(r.rule_type), sqlText(r.severity), sqlBool(r.enabled), sqlInt(r.threshold_days, true), sqlText(r.updated_at),
      ].join(", ")}) ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled, severity = EXCLUDED.severity, threshold_days = EXCLUDED.threshold_days, updated_at = EXCLUDED.updated_at;`,
    );
  }

  const scheds = sqliteDb.sqlite.prepare("SELECT * FROM scan_schedule").all() as Array<Record<string, unknown>>;
  for (const r of scheds) {
    lines.push(
      `INSERT INTO scan_schedule (id, enabled, frequency_minutes, include_code, include_saas, include_api, stale_audit_days, last_run_at, last_status, last_error, next_run_at, retry_count, updated_at) VALUES (${[
        sqlText(r.id), sqlBool(r.enabled), sqlInt(r.frequency_minutes, false, 60),
        sqlBool(r.include_code), sqlBool(r.include_saas), sqlBool(r.include_api),
        sqlInt(r.stale_audit_days, false, 90), sqlText(r.last_run_at ?? null), sqlText(r.last_status ?? "idle"),
        sqlText(r.last_error ?? null), sqlText(r.next_run_at ?? null), sqlInt(r.retry_count, false, 0), sqlText(r.updated_at),
      ].join(", ")}) ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled, frequency_minutes = EXCLUDED.frequency_minutes, updated_at = EXCLUDED.updated_at;`,
    );
  }

  const alerts = sqliteDb.sqlite.prepare("SELECT * FROM monitoring_alerts").all() as Array<Record<string, unknown>>;
  for (const r of alerts) {
    lines.push(
      `INSERT INTO monitoring_alerts (id, alert_key, category, severity, title, detail, status, affected_count, created_at, updated_at) VALUES (${[
        sqlText(r.id), sqlText(r.alert_key), sqlText(r.category), sqlText(r.severity),
        sqlText(r.title), sqlText(r.detail), sqlText(r.status), sqlInt(r.affected_count), sqlText(r.created_at), sqlText(r.updated_at),
      ].join(", ")}) ON CONFLICT (alert_key) DO UPDATE SET status = EXCLUDED.status, affected_count = EXCLUDED.affected_count, updated_at = EXCLUDED.updated_at;`,
    );
  }

  const historyRows = sqliteDb.sqlite.prepare("SELECT * FROM system_change_history").all() as Array<Record<string, unknown>>;
  for (const r of historyRows) {
    lines.push(
      `INSERT INTO system_change_history (id, system_id, system_name, change_type, actor, summary, changes_json, changed_at) VALUES (${[
        sqlText(r.id), sqlText(r.system_id), sqlText(r.system_name), sqlText(r.change_type),
        sqlText(r.actor), sqlText(r.summary), sqlJsonb(r.changes_json, {}), sqlText(r.changed_at),
      ].join(", ")}) ON CONFLICT (id) DO NOTHING;`,
    );
  }

  const exportRows = sqliteDb.sqlite.prepare("SELECT * FROM export_history").all() as Array<Record<string, unknown>>;
  for (const r of exportRows) {
    lines.push(
      `INSERT INTO export_history (id, format, report_version, actor, record_count, filter_summary, checksum_sha256, exported_at) VALUES (${[
        sqlText(r.id), sqlText(r.format), sqlText(r.report_version), sqlText(r.actor),
        sqlInt(r.record_count), sqlText(r.filter_summary ?? null), sqlText(r.checksum_sha256), sqlText(r.exported_at),
      ].join(", ")}) ON CONFLICT (id) DO NOTHING;`,
    );
  }

  const qRows = sqliteDb.sqlite.prepare("SELECT * FROM compliance_assessments").all() as Array<Record<string, unknown>>;
  for (const r of qRows) {
    lines.push(
      `INSERT INTO compliance_assessments (id, framework_id, question_id, question_text, response, owner, evidence_note, updated_by, updated_at) VALUES (${[
        sqlText(r.id), sqlText(r.framework_id), sqlText(r.question_id), sqlText(r.question_text),
        sqlText(r.response), sqlText(r.owner ?? null), sqlText(r.evidence_note ?? null), sqlText(r.updated_by), sqlText(r.updated_at),
      ].join(", ")}) ON CONFLICT (framework_id, question_id) DO UPDATE SET response = EXCLUDED.response, owner = EXCLUDED.owner, evidence_note = EXCLUDED.evidence_note, updated_at = EXCLUDED.updated_at;`,
    );
  }

  const evRows = sqliteDb.sqlite.prepare("SELECT * FROM evidence_attachments").all() as Array<Record<string, unknown>>;
  for (const r of evRows) {
    lines.push(
      `INSERT INTO evidence_attachments (id, entity_type, entity_id, title, reference_type, reference_value, notes, added_by, created_at) VALUES (${[
        sqlText(r.id), sqlText(r.entity_type), sqlText(r.entity_id), sqlText(r.title),
        sqlText(r.reference_type), sqlText(r.reference_value), sqlText(r.notes ?? null), sqlText(r.added_by), sqlText(r.created_at),
      ].join(", ")}) ON CONFLICT (id) DO NOTHING;`,
    );
  }

  const orgRows = sqliteDb.sqlite.prepare("SELECT * FROM organization_settings").all() as Array<Record<string, unknown>>;
  for (const r of orgRows) {
    lines.push(
      `INSERT INTO organization_settings (id, organization_name, default_framework_id, default_review_days, audit_retention_days, ai_officer_contact, environment_label, updated_by, updated_at) VALUES (${[
        sqlText(r.id), sqlText(r.organization_name), sqlText(r.default_framework_id),
        sqlInt(r.default_review_days, false, 90), sqlInt(r.audit_retention_days, false, 365),
        sqlText(r.ai_officer_contact ?? null), sqlText(r.environment_label ?? "development"), sqlText(r.updated_by ?? "system"), sqlText(r.updated_at),
      ].join(", ")}) ON CONFLICT (id) DO UPDATE SET organization_name = EXCLUDED.organization_name, default_framework_id = EXCLUDED.default_framework_id, default_review_days = EXCLUDED.default_review_days, audit_retention_days = EXCLUDED.audit_retention_days, ai_officer_contact = EXCLUDED.ai_officer_contact, environment_label = EXCLUDED.environment_label, updated_at = EXCLUDED.updated_at;`,
    );
  }

  lines.push("");
  lines.push("COMMIT;");
  lines.push("");
  return lines.join("\n");
}
