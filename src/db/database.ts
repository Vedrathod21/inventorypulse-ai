import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface MigrationRecord {
  version: number;
  name: string;
  applied_at: string;
}

interface MigrationDef {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: MigrationDef[] = [
  {
    version: 1,
    name: "001_initial_inventory",
    sql: `
      CREATE TABLE IF NOT EXISTS ai_systems (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        name_lower TEXT NOT NULL UNIQUE,
        description TEXT,
        owner TEXT,
        department TEXT,
        vendor TEXT,
        version TEXT,
        risk_level TEXT NOT NULL,
        status TEXT NOT NULL,
        discovery_source TEXT NOT NULL,
        is_shadow INTEGER NOT NULL DEFAULT 0,
        is_embedded INTEGER NOT NULL DEFAULT 0,
        eu_ai_act_category TEXT,
        purpose TEXT,
        data_categories_json TEXT NOT NULL DEFAULT '[]',
        endpoints_json TEXT NOT NULL DEFAULT '[]',
        models_used_json TEXT NOT NULL DEFAULT '[]',
        first_discovered TEXT NOT NULL,
        last_seen TEXT NOT NULL,
        last_audited TEXT,
        evidence_json TEXT NOT NULL DEFAULT '[]',
        tags_json TEXT NOT NULL DEFAULT '[]',
        compliance_notes TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );

      CREATE INDEX IF NOT EXISTS idx_ai_systems_last_seen ON ai_systems (last_seen DESC);
      CREATE INDEX IF NOT EXISTS idx_ai_systems_is_shadow ON ai_systems (is_shadow);
      CREATE INDEX IF NOT EXISTS idx_ai_systems_status ON ai_systems (status);
      CREATE INDEX IF NOT EXISTS idx_ai_systems_risk ON ai_systems (risk_level);

      CREATE TABLE IF NOT EXISTS pulse_reports (
        pulse_id TEXT PRIMARY KEY,
        run_at TEXT NOT NULL,
        inventory_health TEXT NOT NULL,
        new_shadow_systems INTEGER NOT NULL DEFAULT 0,
        updated_systems INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pulse_reports_run_at ON pulse_reports (run_at DESC);

      CREATE TABLE IF NOT EXISTS connector_runs (
        connector_id TEXT PRIMARY KEY,
        last_run_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: "002_governance_vendors_incidents_audit",
    sql: `
      CREATE TABLE IF NOT EXISTS vendors (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        name_lower TEXT NOT NULL UNIQUE,
        ai_provider_type TEXT NOT NULL,
        approval_status TEXT NOT NULL,
        risk_tier TEXT NOT NULL,
        dpa_status TEXT NOT NULL,
        training_opt_out TEXT NOT NULL,
        security_notes TEXT,
        last_reviewed TEXT,
        next_review_due TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL,
        affected_system_ids_json TEXT NOT NULL DEFAULT '[]',
        affected_system_names_json TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT 'manual_registration',
        description TEXT NOT NULL,
        remediation_plan TEXT,
        reporter TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        timeline_json TEXT NOT NULL DEFAULT '[]'
      );

      CREATE INDEX IF NOT EXISTS idx_incidents_updated_at ON incidents (updated_at DESC);

      CREATE TABLE IF NOT EXISTS governance_decisions (
        id TEXT PRIMARY KEY,
        system_id TEXT NOT NULL,
        system_name TEXT NOT NULL,
        decision TEXT NOT NULL,
        reviewer TEXT NOT NULL,
        rationale TEXT NOT NULL,
        review_due TEXT,
        decided_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_decisions_decided_at ON governance_decisions (decided_at DESC);

      CREATE TABLE IF NOT EXISTS audit_log (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT,
        entity_name TEXT,
        summary TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_audit_log_timestamp ON audit_log (timestamp DESC);
    `,
  },
  {
    version: 3,
    name: "003_auth_rbac_users_sessions",
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'governor', 'auditor', 'viewer')),
        password_hash TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT,
        email TEXT NOT NULL,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'governor', 'auditor', 'viewer')),
        auth_source TEXT NOT NULL DEFAULT 'local_user',
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions (expires_at);
    `,
  },
  {
    version: 4,
    name: "004_policies_scheduler_alerts",
    sql: `
      CREATE TABLE IF NOT EXISTS governance_policies (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        rule_type TEXT NOT NULL,
        severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
        enabled INTEGER NOT NULL DEFAULT 1,
        threshold_days INTEGER,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scan_schedule (
        id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 0,
        frequency_minutes INTEGER NOT NULL DEFAULT 60,
        include_code INTEGER NOT NULL DEFAULT 1,
        include_saas INTEGER NOT NULL DEFAULT 1,
        include_api INTEGER NOT NULL DEFAULT 1,
        stale_audit_days INTEGER NOT NULL DEFAULT 90,
        last_run_at TEXT,
        last_status TEXT,
        last_error TEXT,
        next_run_at TEXT,
        retry_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS monitoring_alerts (
        id TEXT PRIMARY KEY,
        alert_key TEXT NOT NULL UNIQUE,
        category TEXT NOT NULL,
        severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'acknowledged', 'resolved')),
        affected_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_alerts_status ON monitoring_alerts (status);
    `,
  },
  {
    version: 5,
    name: "005_history_exports_questionnaires",
    sql: `
      CREATE TABLE IF NOT EXISTS system_change_history (
        id TEXT PRIMARY KEY,
        system_id TEXT NOT NULL,
        system_name TEXT NOT NULL,
        change_type TEXT NOT NULL,
        actor TEXT NOT NULL,
        summary TEXT NOT NULL,
        changes_json TEXT NOT NULL DEFAULT '{}',
        changed_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_change_history_system ON system_change_history (system_id, changed_at DESC);

      CREATE TABLE IF NOT EXISTS export_history (
        id TEXT PRIMARY KEY,
        format TEXT NOT NULL,
        report_version TEXT NOT NULL,
        actor TEXT NOT NULL,
        record_count INTEGER NOT NULL DEFAULT 0,
        filter_summary TEXT,
        checksum_sha256 TEXT NOT NULL,
        exported_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_export_history_time ON export_history (exported_at DESC);

      CREATE TABLE IF NOT EXISTS compliance_assessments (
        id TEXT PRIMARY KEY,
        framework_id TEXT NOT NULL,
        question_id TEXT NOT NULL,
        question_text TEXT NOT NULL,
        response TEXT NOT NULL CHECK (response IN ('yes', 'partial', 'no', 'n_a')),
        owner TEXT,
        evidence_note TEXT,
        updated_by TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (framework_id, question_id)
      );
    `,
  },
  {
    version: 6,
    name: "006_evidence_and_org_settings",
    sql: `
      CREATE TABLE IF NOT EXISTS evidence_attachments (
        id TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL CHECK (entity_type IN ('system', 'vendor', 'incident', 'compliance')),
        entity_id TEXT NOT NULL,
        title TEXT NOT NULL,
        reference_type TEXT NOT NULL CHECK (reference_type IN ('url', 'document_ref', 'ticket')),
        reference_value TEXT NOT NULL,
        notes TEXT,
        added_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_evidence_entity ON evidence_attachments (entity_type, entity_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS organization_settings (
        id TEXT PRIMARY KEY,
        organization_name TEXT NOT NULL DEFAULT 'Cloud Dynasty Workspace',
        default_framework_id TEXT NOT NULL DEFAULT 'eu_ai_act',
        default_review_days INTEGER NOT NULL DEFAULT 90,
        audit_retention_days INTEGER NOT NULL DEFAULT 365,
        ai_officer_contact TEXT,
        environment_label TEXT NOT NULL DEFAULT 'development',
        updated_by TEXT NOT NULL DEFAULT 'system',
        updated_at TEXT NOT NULL
      );
    `,
  },
];

export class InventoryDatabase {
  readonly sqlite: DatabaseSync;
  readonly location: string;

  constructor(dbPath?: string) {
    let resolved =
      dbPath ??
      (process.env.NODE_ENV === "test"
        ? ":memory:"
        : process.env.DB_PATH?.trim() ||
          (process.env.VERCEL
            ? path.join(os.tmpdir(), "inventorypulse.db")
            : path.resolve(process.cwd(), "data/inventorypulse.db")));

    if (resolved !== ":memory:") {
      try {
        const dir = path.dirname(path.resolve(resolved));
        fs.mkdirSync(dir, { recursive: true });
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === "EROFS" || code === "EACCES") {
          resolved = path.join(os.tmpdir(), path.basename(resolved));
          fs.mkdirSync(path.dirname(resolved), { recursive: true });
        } else {
          throw err;
        }
      }
    }

    this.location = resolved;

    this.sqlite = new DatabaseSync(resolved);
    this.sqlite.exec("PRAGMA foreign_keys = ON;");
    if (resolved !== ":memory:") {
      this.sqlite.exec("PRAGMA journal_mode = WAL;");
    }
    this.sqlite.exec("PRAGMA busy_timeout = 5000;");

    this.runMigrations();
  }

  private runMigrations(): void {
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = this.sqlite
      .prepare("SELECT version FROM schema_migrations")
      .all() as Array<{ version: number }>;
    const applied = new Set(appliedRows.map((r) => Number(r.version)));

    const insertMigration = this.sqlite.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    );

    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      this.transaction(() => {
        this.sqlite.exec(migration.sql);
        insertMigration.run(migration.version, migration.name, new Date().toISOString());
      });
    }
  }

  transaction<T>(fn: () => T): T {
    this.sqlite.exec("BEGIN IMMEDIATE;");
    try {
      const result = fn();
      this.sqlite.exec("COMMIT;");
      return result;
    } catch (err) {
      this.sqlite.exec("ROLLBACK;");
      throw err;
    }
  }

  listMigrations(): MigrationRecord[] {
    return this.sqlite
      .prepare("SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC")
      .all() as unknown as MigrationRecord[];
  }

  createBackupSnapshot(destPath: string): void {
    const resolved = path.resolve(destPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.rmSync(resolved, { force: true });
    const escaped = resolved.replace(/'/g, "''");
    this.sqlite.exec(`VACUUM INTO '${escaped}';`);
  }

  close(): void {
    this.sqlite.close();
  }
}
