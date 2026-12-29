import { randomUUID } from "node:crypto";
import type { InventoryDatabase } from "./db/database.js";
import type { AIIncident, VendorProfile } from "./enterprise.js";
import { utcNowIso, type AISystem } from "./models.js";
import type { PolicyViolation } from "./policies.js";

export interface ScanSchedule {
  id: string;
  enabled: boolean;
  frequency_minutes: number;
  include_code: boolean;
  include_saas: boolean;
  include_api: boolean;
  stale_audit_days: number;
  last_run_at: string | null;
  last_status: "idle" | "ok" | "error";
  last_error: string | null;
  next_run_at: string | null;
  retry_count: number;
  updated_at: string;
}

export interface MonitoringAlert {
  id: string;
  alert_key: string;
  category: "shadow_ai" | "incident" | "stale_inventory" | "policy_violation" | "vendor_dpa";
  severity: "critical" | "high" | "medium" | "low";
  title: string;
  detail: string;
  status: "active" | "acknowledged" | "resolved";
  affected_count: number;
  created_at: string;
  updated_at: string;
}

const DEFAULT_ID = "default";

export class MonitoringScheduler {
  readonly db: InventoryDatabase;
  private timer: NodeJS.Timeout | null = null;
  private runCallback: (() => Promise<void> | void) | null = null;

  constructor(db: InventoryDatabase) {
    this.db = db;
    this.ensureDefaultSchedule();
  }

  private ensureDefaultSchedule(): void {
    const existing = this.db.sqlite
      .prepare("SELECT id FROM scan_schedule WHERE id = ?")
      .get(DEFAULT_ID) as { id: string } | undefined;
    if (existing) return;

    this.db.sqlite
      .prepare(
        `INSERT INTO scan_schedule (
          id, enabled, frequency_minutes, include_code, include_saas, include_api,
          stale_audit_days, last_run_at, last_status, last_error, next_run_at, retry_count, updated_at
        ) VALUES (?, 0, 60, 1, 1, 1, 90, NULL, 'idle', NULL, NULL, 0, ?)`,
      )
      .run(DEFAULT_ID, utcNowIso());
  }

  getSchedule(): ScanSchedule {
    const row = this.db.sqlite
      .prepare("SELECT * FROM scan_schedule WHERE id = ?")
      .get(DEFAULT_ID) as {
      id: string;
      enabled: number;
      frequency_minutes: number;
      include_code: number;
      include_saas: number;
      include_api: number;
      stale_audit_days: number;
      last_run_at: string | null;
      last_status: "idle" | "ok" | "error" | null;
      last_error: string | null;
      next_run_at: string | null;
      retry_count: number;
      updated_at: string;
    };

    return {
      id: row.id,
      enabled: row.enabled === 1,
      frequency_minutes: row.frequency_minutes,
      include_code: row.include_code === 1,
      include_saas: row.include_saas === 1,
      include_api: row.include_api === 1,
      stale_audit_days: row.stale_audit_days,
      last_run_at: row.last_run_at,
      last_status: row.last_status ?? "idle",
      last_error: row.last_error,
      next_run_at: row.next_run_at,
      retry_count: row.retry_count,
      updated_at: row.updated_at,
    };
  }

  updateSchedule(
    patch: Partial<
      Pick<
        ScanSchedule,
        "enabled" | "frequency_minutes" | "include_code" | "include_saas" | "include_api" | "stale_audit_days"
      >
    >,
  ): ScanSchedule {
    const current = this.getSchedule();
    const enabled = patch.enabled !== undefined ? patch.enabled : current.enabled;
    const freq = Math.min(10_080, Math.max(5, Math.round(patch.frequency_minutes ?? current.frequency_minutes)));
    const staleDays = Math.min(365, Math.max(7, Math.round(patch.stale_audit_days ?? current.stale_audit_days)));
    const nextRun = enabled ? new Date(Date.now() + freq * 60_000).toISOString() : null;

    this.db.sqlite
      .prepare(
        `UPDATE scan_schedule
         SET enabled = ?, frequency_minutes = ?, include_code = ?, include_saas = ?,
             include_api = ?, stale_audit_days = ?, next_run_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        enabled ? 1 : 0,
        freq,
        (patch.include_code ?? current.include_code) ? 1 : 0,
        (patch.include_saas ?? current.include_saas) ? 1 : 0,
        (patch.include_api ?? current.include_api) ? 1 : 0,
        staleDays,
        nextRun,
        utcNowIso(),
        DEFAULT_ID,
      );

    this.rescheduleTimer();
    return this.getSchedule();
  }

  recordRunResult(status: "ok" | "error", errorMsg?: string): ScanSchedule {
    const current = this.getSchedule();
    const now = new Date();
    const retryCount = status === "error" ? current.retry_count + 1 : 0;
    const nextRun = current.enabled
      ? new Date(now.getTime() + current.frequency_minutes * 60_000).toISOString()
      : null;

    this.db.sqlite
      .prepare(
        `UPDATE scan_schedule
         SET last_run_at = ?, last_status = ?, last_error = ?, next_run_at = ?, retry_count = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        now.toISOString(),
        status,
        errorMsg?.slice(0, 300) ?? null,
        nextRun,
        retryCount,
        now.toISOString(),
        DEFAULT_ID,
      );

    return this.getSchedule();
  }

  attachRunner(fn: () => Promise<void> | void): void {
    this.runCallback = fn;
    this.rescheduleTimer();
  }

  private rescheduleTimer(): void {
    this.stop();
    const sched = this.getSchedule();
    if (!sched.enabled || !this.runCallback) return;

    const intervalMs = sched.frequency_minutes * 60_000;
    this.timer = setInterval(async () => {
      if (!this.runCallback) return;
      try {
        await this.runCallback();
        this.recordRunResult("ok");
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Scheduled scan failed";
        this.recordRunResult("error", msg);
      }
    }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  syncAlerts(params: {
    systems: AISystem[];
    vendors: VendorProfile[];
    incidents: AIIncident[];
    violations: PolicyViolation[];
  }): MonitoringAlert[] {
    const sched = this.getSchedule();
    const now = utcNowIso();
    const activeKeys = new Set<string>();

    const upsertAlert = (
      alertKey: string,
      category: MonitoringAlert["category"],
      severity: MonitoringAlert["severity"],
      title: string,
      detail: string,
      affectedCount: number,
    ) => {
      activeKeys.add(alertKey);
      const existing = this.db.sqlite
        .prepare("SELECT id, status FROM monitoring_alerts WHERE alert_key = ?")
        .get(alertKey) as { id: string; status: MonitoringAlert["status"] } | undefined;

      if (existing) {
        // Preserve acknowledged status until resolved
        const nextStatus = existing.status === "acknowledged" ? "acknowledged" : "active";
        this.db.sqlite
          .prepare(
            `UPDATE monitoring_alerts
             SET severity = ?, title = ?, detail = ?, status = ?, affected_count = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(severity, title, detail, nextStatus, affectedCount, now, existing.id);
      } else {
        this.db.sqlite
          .prepare(
            `INSERT INTO monitoring_alerts (
              id, alert_key, category, severity, title, detail, status, affected_count, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
          )
          .run(randomUUID(), alertKey, category, severity, title, detail, affectedCount, now, now);
      }
    };

    const shadows = params.systems.filter((s) => s.is_shadow);
    if (shadows.length > 0) {
      upsertAlert(
        "shadow_ai_unresolved",
        "shadow_ai",
        shadows.length >= 3 ? "high" : "medium",
        `${shadows.length} unresolved Shadow AI system(s)`,
        `Unregistered tools requiring triage: ${shadows.slice(0, 4).map((s) => s.name).join(", ")}.`,
        shadows.length,
      );
    }

    const openSevere = params.incidents.filter(
      (i) => i.status !== "resolved" && (i.severity === "critical" || i.severity === "high"),
    );
    if (openSevere.length > 0) {
      upsertAlert(
        "open_severe_incidents",
        "incident",
        openSevere.some((i) => i.severity === "critical") ? "critical" : "high",
        `${openSevere.length} open high/critical AI incident(s)`,
        openSevere.map((i) => i.title).slice(0, 3).join("; "),
        openSevere.length,
      );
    }

    const cutoffMs = Date.now() - sched.stale_audit_days * 86_400_000;
    const stale = params.systems.filter((s) => {
      if (!s.last_audited) return true;
      const t = Date.parse(s.last_audited);
      return Number.isNaN(t) || t < cutoffMs;
    });
    if (stale.length > 0) {
      upsertAlert(
        "stale_audit_inventory",
        "stale_inventory",
        "medium",
        `${stale.length} system(s) overdue for governance audit`,
        `Audit threshold is ${sched.stale_audit_days} day(s). Prioritize unreviewed systems in the Register.`,
        stale.length,
      );
    }

    const missingDpa = params.vendors.filter(
      (v) => v.dpa_status === "missing" && v.approval_status !== "restricted",
    );
    if (missingDpa.length > 0) {
      upsertAlert(
        "vendors_missing_dpa",
        "vendor_dpa",
        "medium",
        `${missingDpa.length} vendor(s) missing signed DPA`,
        `Complete data processing agreements for: ${missingDpa.map((v) => v.name).join(", ")}.`,
        missingDpa.length,
      );
    }

    for (const v of params.violations) {
      upsertAlert(
        `policy_${v.policy_code}`,
        "policy_violation",
        v.severity,
        `Policy ${v.policy_code}: ${v.policy_title}`,
        `${v.count} system(s) in violation. ${v.remediation_hint}`,
        v.count,
      );
    }

    // Auto-resolve alerts whose live conditions cleared
    const existingRows = this.db.sqlite
      .prepare("SELECT id, alert_key, status FROM monitoring_alerts WHERE status != 'resolved'")
      .all() as Array<{ id: string; alert_key: string; status: string }>;

    for (const row of existingRows) {
      if (!activeKeys.has(row.alert_key)) {
        this.db.sqlite
          .prepare("UPDATE monitoring_alerts SET status = 'resolved', updated_at = ? WHERE id = ?")
          .run(now, row.id);
      }
    }

    return this.listAlerts();
  }

  listAlerts(includeResolved = false): MonitoringAlert[] {
    const sql = includeResolved
      ? "SELECT * FROM monitoring_alerts ORDER BY updated_at DESC LIMIT 100"
      : "SELECT * FROM monitoring_alerts WHERE status != 'resolved' ORDER BY updated_at DESC LIMIT 100";
    return this.db.sqlite.prepare(sql).all() as unknown as MonitoringAlert[];
  }

  acknowledgeAlert(id: string): MonitoringAlert | null {
    const existing = this.db.sqlite
      .prepare("SELECT * FROM monitoring_alerts WHERE id = ?")
      .get(id) as MonitoringAlert | undefined;
    if (!existing) return null;

    const now = utcNowIso();
    this.db.sqlite
      .prepare("UPDATE monitoring_alerts SET status = 'acknowledged', updated_at = ? WHERE id = ?")
      .run(now, id);

    return {
      ...existing,
      status: "acknowledged",
      updated_at: now,
    };
  }
}
