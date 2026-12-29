import fs from "node:fs";
import path from "node:path";
import type { EnterpriseGovernanceStore } from "../enterprise.js";
import { getPostgresStatus } from "../db/postgres.js";
import { DiscoverySource, utcNowIso, type DiscoveryResult, type PulseReport } from "../models.js";
import type { InventoryPulseService } from "../service.js";
import { analyzeTelemetryLogs } from "./apiTelemetry.js";
import { runLiveGitHubScan } from "./github.js";
import { runLiveLocalCodeScan } from "./localCode.js";
import { analyzeSaasCatalog, discoverLiveSaasFromApis } from "./saasCatalog.js";

export interface LiveStreamStatus {
  stream: "code" | "saas" | "api_telemetry";
  connector_id: string;
  status: "ran_live" | "unconfigured" | "skipped" | "error";
  systems_detected: number;
  detail: string;
}

export interface LivePulseExecutionResult {
  mode: "live";
  report: PulseReport;
  streams: LiveStreamStatus[];
}

function resolveContainedEnvFile(envVarName: string): string | null {
  const raw = process.env[envVarName]?.trim();
  if (!raw) return null;
  const root = path.resolve(process.env.CODE_SCAN_ROOT?.trim() || process.cwd());
  const candidate = path.resolve(root, raw);
  const normalizedRoot = root.endsWith(path.sep) ? root : root + path.sep;
  if (candidate !== root && !candidate.startsWith(normalizedRoot)) {
    throw new Error(`${envVarName} must point to a file within the workspace root directory.`);
  }
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
    throw new Error(`${envVarName} target file does not exist.`);
  }
  return candidate;
}

export async function runLiveConnectorPulse(options: {
  service: InventoryPulseService;
  governance: EnterpriseGovernanceStore;
  include_code?: boolean;
  include_saas?: boolean;
  include_api?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<LivePulseExecutionResult> {
  const includeCode = options.include_code ?? true;
  const includeSaas = options.include_saas ?? true;
  const includeApi = options.include_api ?? true;
  const discoveries: DiscoveryResult[] = [];
  const streams: LiveStreamStatus[] = [];

  if (!includeCode) {
    streams.push({
      stream: "code",
      connector_id: "code_local_live",
      status: "skipped",
      systems_detected: 0,
      detail: "Excluded by caller.",
    });
  } else {
    try {
      const localRes = runLiveLocalCodeScan();
      options.governance.recordConnectorRun("code_local_live");
      const codeSystems = [...localRes.systems_found];
      let ghDetail = "";
      if (process.env.GITHUB_REPO?.trim()) {
        try {
          const gh = await runLiveGitHubScan({ fetchImpl: options.fetchImpl });
          options.governance.recordConnectorRun("github_live");
          codeSystems.push(...gh.systems_found);
          ghDetail = ` + GitHub (${gh.repository}: ${gh.findings.length} finding(s))`;
        } catch (err) {
          ghDetail = ` (GitHub scan failed: ${err instanceof Error ? err.message : "error"})`;
        }
      }
      discoveries.push({
        source: DiscoverySource.CODE_SCAN,
        systems_found: codeSystems,
        scanned_at: utcNowIso(),
        notes: `Live local scan (${localRes.files_inspected} files)${ghDetail}`,
        confidence: 0.9,
      });
      streams.push({
        stream: "code",
        connector_id: "code_local_live",
        status: "ran_live",
        systems_detected: codeSystems.length,
        detail: `Inspected ${localRes.files_inspected} workspace file(s)${ghDetail}.`,
      });
    } catch (err) {
      streams.push({
        stream: "code",
        connector_id: "code_local_live",
        status: "error",
        systems_detected: 0,
        detail: err instanceof Error ? err.message : "Code scan error",
      });
    }
  }

  if (!includeSaas) {
    streams.push({
      stream: "saas",
      connector_id: "saas_catalog_live",
      status: "skipped",
      systems_detected: 0,
      detail: "Excluded by caller.",
    });
  } else {
    const saasSystems = [];
    const details: string[] = [];
    let ranAnySaas = false;

    try {
      const catalogPath = resolveContainedEnvFile("SAAS_CATALOG_PATH");
      if (catalogPath) {
        const raw = fs.readFileSync(catalogPath, "utf8");
        const parsed = analyzeSaasCatalog(raw, "auto");
        saasSystems.push(...parsed.systems_found);
        options.governance.recordConnectorRun("saas_catalog_live");
        details.push(`Catalog file: ${parsed.matches.length} matched product(s)`);
        ranAnySaas = true;
      }
    } catch (err) {
      details.push(`Catalog file error: ${err instanceof Error ? err.message : "invalid path"}`);
    }

    if (process.env.SLACK_BOT_TOKEN?.trim() || process.env.NOTION_TOKEN?.trim()) {
      const apiRes = await discoverLiveSaasFromApis(options.fetchImpl);
      saasSystems.push(...apiRes.systems_found);
      if (process.env.SLACK_BOT_TOKEN?.trim()) options.governance.recordConnectorRun("slack_live");
      if (process.env.NOTION_TOKEN?.trim()) options.governance.recordConnectorRun("notion_live");
      details.push(
        apiRes.statuses
          .filter((s) => s.configured)
          .map((s) => `${s.provider}: ${s.connected ? "connected" : s.detail}`)
          .join("; "),
      );
      ranAnySaas = true;
    }

    if (ranAnySaas) {
      discoveries.push({
        source: DiscoverySource.SAAS_SCAN,
        systems_found: saasSystems,
        scanned_at: utcNowIso(),
        notes: `Live SaaS discovery (${details.join(" | ")})`,
        confidence: 0.9,
      });
      streams.push({
        stream: "saas",
        connector_id: "saas_catalog_live",
        status: "ran_live",
        systems_detected: saasSystems.length,
        detail: details.join(" | "),
      });
    } else {
      streams.push({
        stream: "saas",
        connector_id: "saas_catalog_live",
        status: "unconfigured",
        systems_detected: 0,
        detail:
          details[0] ??
          "Set SAAS_CATALOG_PATH, SLACK_BOT_TOKEN, or NOTION_TOKEN for automated SaaS pulses (or upload CSV/JSON manually in Live Workbench).",
      });
    }
  }

  if (!includeApi) {
    streams.push({
      stream: "api_telemetry",
      connector_id: "telemetry_log_live",
      status: "skipped",
      systems_detected: 0,
      detail: "Excluded by caller.",
    });
  } else {
    try {
      const logPath = resolveContainedEnvFile("TELEMETRY_LOG_PATH");
      if (!logPath) {
        streams.push({
          stream: "api_telemetry",
          connector_id: "telemetry_log_live",
          status: "unconfigured",
          systems_detected: 0,
          detail:
            "Set TELEMETRY_LOG_PATH for automated proxy log pulses (or paste gateway logs manually in Live Workbench).",
        });
      } else {
        const raw = fs.readFileSync(logPath, "utf8");
        const tel = analyzeTelemetryLogs(raw);
        options.governance.recordConnectorRun("telemetry_log_live");
        discoveries.push({
          source: DiscoverySource.API_TELEMETRY,
          systems_found: tel.systems_found,
          scanned_at: utcNowIso(),
          notes: `Live proxy log scan (${tel.lines_inspected} lines, ${tel.findings.length} provider(s))`,
          confidence: 0.88,
        });
        streams.push({
          stream: "api_telemetry",
          connector_id: "telemetry_log_live",
          status: "ran_live",
          systems_detected: tel.systems_found.length,
          detail: `Analyzed ${tel.lines_inspected} log line(s); detected ${tel.findings.length} AI provider(s).`,
        });
      }
    } catch (err) {
      streams.push({
        stream: "api_telemetry",
        connector_id: "telemetry_log_live",
        status: "error",
        systems_detected: 0,
        detail: err instanceof Error ? err.message : "Telemetry log scan error",
      });
    }
  }

  let newShadow = 0;
  let updated = 0;
  for (const d of discoveries) {
    const [n, u] = options.service.ingestDiscovery(d);
    newShadow += n;
    updated += u;
  }
  const report = options.service.buildPulseReport(discoveries, newShadow, updated);

  return {
    mode: "live",
    report,
    streams,
  };
}

export function getConnectorDiagnostics() {
  const pg = getPostgresStatus();
  return {
    checked_at: utcNowIso(),
    auth_enabled: process.env.ENABLE_AUTH === "true",
    admin_passcode_configured: Boolean(process.env.ADMIN_PASSCODE?.trim()),
    storage: {
      sqlite_wal_active: true,
      postgres_configured: pg.postgres_configured,
      postgres_host: pg.postgres_host,
      postgres_database: pg.postgres_database,
      postgres_ssl_enabled: pg.ssl_enabled,
    },
    connectors: {
      code_local_live: {
        live_ready: true,
        code_scan_root_override: Boolean(process.env.CODE_SCAN_ROOT?.trim()),
      },
      github_live: {
        live_ready: true,
        public_repo_scan_ready: true,
        default_repo_configured: Boolean(process.env.GITHUB_REPO?.trim()),
        token_configured: Boolean(process.env.GITHUB_TOKEN?.trim()),
        required_env_for_private: ["GITHUB_TOKEN", "GITHUB_REPO"],
      },
      saas_catalog_live: {
        live_ready: true,
        auto_file_configured: Boolean(process.env.SAAS_CATALOG_PATH?.trim()),
        slack_configured: Boolean(process.env.SLACK_BOT_TOKEN?.trim()),
        notion_configured: Boolean(process.env.NOTION_TOKEN?.trim()),
      },
      telemetry_log_live: {
        live_ready: true,
        auto_file_configured: Boolean(process.env.TELEMETRY_LOG_PATH?.trim()),
      },
    },
  };
}
