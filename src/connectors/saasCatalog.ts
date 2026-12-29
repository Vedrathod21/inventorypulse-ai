import {
  createAISystem,
  DiscoverySource,
  RiskLevel,
  SystemStatus,
  type AISystem,
} from "../models.js";

export interface KnownSaasAiVendor {
  vendor: string;
  product: string;
  match: RegExp;
  purpose: string;
  data_categories: string[];
  default_risk: RiskLevel;
}

export const KNOWN_EMBEDDED_AI_SAAS: KnownSaasAiVendor[] = [
  { vendor: "Salesforce", product: "Salesforce Einstein AI", match: /\bsalesforce\b|\beinstein\b/i, purpose: "CRM summarization, forecasting, and agent assist", data_categories: ["crm_data", "customer_communication"], default_risk: RiskLevel.LIMITED },
  { vendor: "Slack / Salesforce", product: "Slack AI", match: /\bslack\b/i, purpose: "Channel recap, thread summarization, and workspace search", data_categories: ["internal_messaging"], default_risk: RiskLevel.LIMITED },
  { vendor: "Notion", product: "Notion AI", match: /\bnotion\b/i, purpose: "Document drafting, Q&A, and knowledge summarization", data_categories: ["internal_docs", "knowledge_base"], default_risk: RiskLevel.LIMITED },
  { vendor: "Microsoft", product: "Microsoft 365 Copilot", match: /\bmicrosoft\s*365\b|\boffice\s*365\b|\bm365\b|\bcopilot\b/i, purpose: "Embedded productivity AI across Docs, Mail, and Teams", data_categories: ["internal_docs", "email", "meetings"], default_risk: RiskLevel.LIMITED },
  { vendor: "GitHub / Microsoft", product: "GitHub Copilot", match: /\bgithub\b/i, purpose: "AI-assisted source code completion and PR review", data_categories: ["source_code"], default_risk: RiskLevel.LIMITED },
  { vendor: "Zoom", product: "Zoom AI Companion", match: /\bzoom\b/i, purpose: "Meeting transcription and automated summaries", data_categories: ["meeting_audio", "transcripts"], default_risk: RiskLevel.LIMITED },
  { vendor: "Zendesk", product: "Zendesk AI", match: /\bzendesk\b/i, purpose: "Customer support ticket triage and draft replies", data_categories: ["customer_support", "pii"], default_risk: RiskLevel.LIMITED },
  { vendor: "HubSpot", product: "HubSpot Breeze AI", match: /\bhubspot\b/i, purpose: "Marketing content generation and CRM enrichment", data_categories: ["marketing_data", "crm_data"], default_risk: RiskLevel.LIMITED },
  { vendor: "Atlassian", product: "Atlassian Intelligence", match: /\batlassian\b|\bjira\b|\bconfluence\b/i, purpose: "Issue summarization and wiki Q&A", data_categories: ["project_docs", "internal_issues"], default_risk: RiskLevel.LIMITED },
  { vendor: "Figma", product: "Figma AI", match: /\bfigma\b/i, purpose: "Design generation and asset renaming", data_categories: ["design_assets"], default_risk: RiskLevel.MINIMAL },
  { vendor: "Grammarly", product: "Grammarly Business", match: /\bgrammarly\b/i, purpose: "Generative writing and tone rewriting", data_categories: ["internal_comms"], default_risk: RiskLevel.LIMITED },
  { vendor: "Linear", product: "Linear AI", match: /\blinear\b/i, purpose: "Issue triage and duplicate detection", data_categories: ["engineering_tickets"], default_risk: RiskLevel.MINIMAL },
  { vendor: "Miro", product: "Miro Assist AI", match: /\bmiro\b/i, purpose: "Whiteboard synthesis and clustering", data_categories: ["strategy_docs"], default_risk: RiskLevel.MINIMAL },
  { vendor: "Intercom", product: "Intercom Fin AI", match: /\bintercom\b/i, purpose: "Automated customer-facing chatbot resolution", data_categories: ["customer_support", "chat_logs"], default_risk: RiskLevel.LIMITED },
  { vendor: "OpenAI", product: "ChatGPT Enterprise / Team", match: /\bchatgpt\b|\bopenai\b/i, purpose: "General-purpose generative AI assistant", data_categories: ["prompt_inputs", "internal_docs"], default_risk: RiskLevel.LIMITED },
  { vendor: "Anthropic", product: "Claude Team / Enterprise", match: /\bclaude\b|\banthropic\b/i, purpose: "General-purpose LLM reasoning and analysis", data_categories: ["prompt_inputs", "internal_docs"], default_risk: RiskLevel.LIMITED },
  { vendor: "Google", product: "Google Workspace Gemini", match: /\bgemini\b|\bgoogle workspace\b/i, purpose: "Embedded AI in Docs, Gmail, Sheets, and Meet", data_categories: ["internal_docs", "email"], default_risk: RiskLevel.LIMITED },
  { vendor: "Anysphere", product: "Cursor AI IDE", match: /\bcursor\b/i, purpose: "AI-native code generation and codebase indexing", data_categories: ["source_code"], default_risk: RiskLevel.LIMITED },
  { vendor: "Perplexity", product: "Perplexity Enterprise Pro", match: /\bperplexity\b/i, purpose: "Web-grounded research synthesis and enterprise search", data_categories: ["internal_queries", "uploaded_docs"], default_risk: RiskLevel.LIMITED },
  { vendor: "ServiceNow", product: "ServiceNow Now Assist", match: /\bservicenow\b|\bnow assist\b/i, purpose: "ITSM ticket summarization and workflow automation", data_categories: ["it_incidents", "employee_data"], default_risk: RiskLevel.LIMITED },
  { vendor: "Snowflake", product: "Snowflake Cortex AI", match: /\bsnowflake\b|\bcortex\b/i, purpose: "In-warehouse LLM SQL inference and document AI", data_categories: ["enterprise_data_warehouse"], default_risk: RiskLevel.HIGH },
  { vendor: "Databricks", product: "Databricks Assistant / Mosaic AI", match: /\bdatabricks\b|\bmosaic\b/i, purpose: "Notebook AI copilot and managed LLM model serving", data_categories: ["analytics_data", "training_datasets"], default_risk: RiskLevel.HIGH },
  { vendor: "Canva", product: "Canva Magic Studio", match: /\bcanva\b/i, purpose: "Generative design copy and image synthesis", data_categories: ["marketing_assets"], default_risk: RiskLevel.MINIMAL },
  { vendor: "Adobe", product: "Adobe Firefly Enterprise", match: /\badobe\b|\bfirefly\b/i, purpose: "Generative creative asset authoring across Creative Cloud", data_categories: ["brand_assets"], default_risk: RiskLevel.MINIMAL },
  { vendor: "Zapier", product: "Zapier AI / Central", match: /\bzapier\b/i, purpose: "Automated workflow orchestration with AI agent steps", data_categories: ["cross_app_webhooks"], default_risk: RiskLevel.LIMITED },
];

export interface SaasCatalogMatch {
  input_name: string;
  matched_product: string;
  vendor: string;
  confidence: number;
  owner: string | null;
}

export interface SaasImportResult {
  connector: "saas_catalog_live";
  mode: "live";
  rows_inspected: number;
  matches: SaasCatalogMatch[];
  unmatched_count: number;
  systems_found: AISystem[];
  scanned_at: string;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  out.push(current.trim());
  return out;
}

function extractEntries(raw: string, format: "auto" | "json" | "csv"): Array<{ name: string; owner?: string | null }> {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const looksJson = format === "json" || (format === "auto" && (trimmed.startsWith("[") || trimmed.startsWith("{")));
  if (looksJson) {
    const parsed = JSON.parse(trimmed) as unknown;
    const recObj = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
    const arr = Array.isArray(parsed)
      ? parsed
      : recObj && Array.isArray(recObj.apps)
        ? recObj.apps
        : recObj && Array.isArray(recObj.logs)
          ? recObj.logs
          : recObj && Array.isArray(recObj.items)
            ? recObj.items
            : recObj && Array.isArray(recObj.integrations)
              ? recObj.integrations
              : [parsed];
    return arr
      .map((item) => {
        if (typeof item === "string") return { name: item.trim() };
        if (typeof item === "object" && item !== null) {
          const rec = item as Record<string, unknown>;
          const name = String(
            rec.name ??
              rec.app ??
              rec.application ??
              rec.app_type ??
              rec.service_type ??
              rec.vendor ??
              rec.label ??
              rec.title ??
              "",
          ).trim();
          const owner =
            typeof (rec.owner ?? rec.user_name ?? rec.admin) === "string" &&
            String(rec.owner ?? rec.user_name ?? rec.admin).trim()
              ? String(rec.owner ?? rec.user_name ?? rec.admin).trim()
              : null;
          return { name, owner };
        }
        return { name: "" };
      })
      .filter((e) => e.name.length > 0);
  }

  // CSV or newline-delimited list
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];

  const headerCells = parseCsvLine(lines[0]).map((c) => c.toLowerCase());
  const hasHeader =
    lines.length > 1 &&
    headerCells.some((c) => ["name", "app", "application", "vendor", "tool", "software", "owner"].includes(c));

  if (hasHeader) {
    const nameIdx = Math.max(
      0,
      headerCells.findIndex((c) => ["name", "app", "application", "vendor", "tool", "software"].includes(c)),
    );
    const ownerIdx = headerCells.findIndex((c) => ["owner", "department", "team", "admin"].includes(c));
    return lines
      .slice(1)
      .map((line) => {
        const cols = parseCsvLine(line);
        return {
          name: (cols[nameIdx] ?? "").trim(),
          owner: ownerIdx >= 0 && cols[ownerIdx]?.trim() ? cols[ownerIdx].trim() : null,
        };
      })
      .filter((e) => e.name.length > 0);
  }

  return lines.map((l) => {
    const cols = parseCsvLine(l);
    return { name: cols[0].trim(), owner: cols[1]?.trim() || null };
  }).filter((e) => e.name.length > 0);
}

export function analyzeSaasCatalog(
  rawInput: string,
  format: "auto" | "json" | "csv" = "auto",
): SaasImportResult {
  const entries = extractEntries(rawInput, format).slice(0, 500);
  const matches: SaasCatalogMatch[] = [];
  const seenProducts = new Set<string>();
  const systemsFound: AISystem[] = [];
  let unmatchedCount = 0;

  for (const entry of entries) {
    const hit = KNOWN_EMBEDDED_AI_SAAS.find((k) => k.match.test(entry.name));
    if (!hit) {
      unmatchedCount += 1;
      continue;
    }

    matches.push({
      input_name: entry.name,
      matched_product: hit.product,
      vendor: hit.vendor,
      confidence: 88,
      owner: entry.owner ?? null,
    });

    if (seenProducts.has(hit.product)) continue;
    seenProducts.add(hit.product);

    systemsFound.push(
      createAISystem({
        name: hit.product,
        description: `Identified from uploaded SSO/procurement catalog entry '${entry.name}'.`,
        vendor: hit.vendor,
        owner: entry.owner ?? null,
        purpose: hit.purpose,
        data_categories: hit.data_categories,
        discovery_source: DiscoverySource.SAAS_SCAN,
        is_embedded: true,
        is_shadow: !entry.owner,
        status: entry.owner ? SystemStatus.DISCOVERED : SystemStatus.SHADOW,
        risk_level: hit.default_risk,
        eu_ai_act_category: hit.default_risk,
        evidence: [
          `saas_catalog_match:${entry.name}`,
          `vendor:${hit.vendor}`,
          `confidence:88%`,
        ],
        tags: ["saas_catalog_live", "embedded-ai"],
        metadata: {
          connector: "saas_catalog_live",
          source_entry: entry.name,
          confidence_score: 88,
        },
      }),
    );
  }

  return {
    connector: "saas_catalog_live",
    mode: "live",
    rows_inspected: entries.length,
    matches,
    unmatched_count: unmatchedCount,
    systems_found: systemsFound,
    scanned_at: new Date().toISOString(),
  };
}

export interface LiveSaasProbeStatus {
  provider: string;
  configured: boolean;
  connected: boolean;
  detail: string;
}

export async function probeConfiguredSaasApis(
  fetchImpl: typeof fetch = fetch,
): Promise<LiveSaasProbeStatus[]> {
  const results: LiveSaasProbeStatus[] = [];

  const slackToken = process.env.SLACK_BOT_TOKEN?.trim();
  if (!slackToken) {
    results.push({
      provider: "Slack",
      configured: false,
      connected: false,
      detail: "Set SLACK_BOT_TOKEN in server environment variables to verify live Slack workspace connection.",
    });
  } else {
    try {
      const r = await fetchImpl("https://slack.com/api/auth.test", {
        method: "POST",
        headers: { Authorization: `Bearer ${slackToken}` },
        signal: AbortSignal.timeout(7_000),
      });
      const json = (await r.json()) as { ok?: boolean; team?: string; error?: string };
      results.push({
        provider: "Slack",
        configured: true,
        connected: Boolean(r.ok && json.ok),
        detail: json.ok ? `Connected to workspace '${json.team ?? "unknown"}'.` : `Auth check failed: ${json.error ?? r.status}`,
      });
    } catch (err) {
      results.push({
        provider: "Slack",
        configured: true,
        connected: false,
        detail: err instanceof Error ? err.message : "Network error",
      });
    }
  }

  const notionToken = process.env.NOTION_TOKEN?.trim();
  if (!notionToken) {
    results.push({
      provider: "Notion",
      configured: false,
      connected: false,
      detail: "Set NOTION_TOKEN in server environment variables to verify live Notion workspace connection.",
    });
  } else {
    try {
      const r = await fetchImpl("https://api.notion.com/v1/users/me", {
        headers: {
          Authorization: `Bearer ${notionToken}`,
          "Notion-Version": "2022-06-28",
        },
        signal: AbortSignal.timeout(7_000),
      });
      const json = (await r.json()) as { name?: string; message?: string };
      results.push({
        provider: "Notion",
        configured: true,
        connected: r.ok,
        detail: r.ok ? `Connected as integration '${json.name ?? "bot"}'.` : `Auth check failed: ${json.message ?? r.status}`,
      });
    } catch (err) {
      results.push({
        provider: "Notion",
        configured: true,
        connected: false,
        detail: err instanceof Error ? err.message : "Network error",
      });
    }
  }

  return results;
}

export interface LiveSaasDiscoveryResult {
  connector: "saas_api_live";
  configured_providers: string[];
  statuses: LiveSaasProbeStatus[];
  systems_found: AISystem[];
  scanned_at: string;
}

export async function discoverLiveSaasFromApis(
  fetchImpl: typeof fetch = fetch,
): Promise<LiveSaasDiscoveryResult> {
  const statuses: LiveSaasProbeStatus[] = [];
  const configuredProviders: string[] = [];
  const systemsFound: AISystem[] = [];

  const slackToken = process.env.SLACK_BOT_TOKEN?.trim();
  if (!slackToken) {
    statuses.push({
      provider: "Slack",
      configured: false,
      connected: false,
      detail: "SLACK_BOT_TOKEN not set.",
    });
  } else {
    configuredProviders.push("Slack");
    try {
      const authRes = await fetchImpl("https://slack.com/api/auth.test", {
        method: "POST",
        headers: { Authorization: `Bearer ${slackToken}` },
        signal: AbortSignal.timeout(7_000),
      });
      const authJson = (await authRes.json()) as { ok?: boolean; team?: string; error?: string };
      if (!authRes.ok || !authJson.ok) {
        statuses.push({
          provider: "Slack",
          configured: true,
          connected: false,
          detail: `Auth failed: ${authJson.error ?? authRes.status}`,
        });
      } else {
        const evidence = [`slack_workspace:${authJson.team ?? "connected"}`];
        try {
          const intRes = await fetchImpl("https://slack.com/api/team.integrationLogs?count=50", {
            headers: { Authorization: `Bearer ${slackToken}` },
            signal: AbortSignal.timeout(7_000),
          });
          if (intRes.ok) {
            const intJson = (await intRes.json()) as {
              ok?: boolean;
              logs?: Array<{ app_type?: string; service_type?: string }>;
            };
            if (intJson.ok && Array.isArray(intJson.logs)) {
              const aiApps = Array.from(
                new Set(
                  intJson.logs
                    .map((l) => l.app_type || l.service_type || "")
                    .filter((name) => /\b(ai|gpt|claude|gemini|copilot|bot|llm|openai)\b/i.test(name)),
                ),
              ).slice(0, 8);
              if (aiApps.length > 0) {
                evidence.push(`slack_ai_integrations:${aiApps.join(", ")}`);
              }
            }
          }
        } catch {
          // Optional scope team:read may not be enabled; workspace auth already succeeded
        }
        statuses.push({
          provider: "Slack",
          configured: true,
          connected: true,
          detail: `Connected to Slack workspace '${authJson.team ?? "unknown"}'.`,
        });
        systemsFound.push(
          createAISystem({
            name: "Slack AI",
            description: `Live Slack workspace discovery for '${authJson.team ?? "workspace"}'.`,
            vendor: "Slack / Salesforce",
            purpose: "Channel recap, thread summarization, and Slack workspace AI integrations",
            data_categories: ["internal_messaging"],
            discovery_source: DiscoverySource.SAAS_SCAN,
            is_embedded: true,
            is_shadow: false,
            status: SystemStatus.DISCOVERED,
            risk_level: RiskLevel.LIMITED,
            eu_ai_act_category: "limited",
            evidence,
            tags: ["slack_live", "embedded-ai"],
            metadata: { connector: "slack_live", workspace: authJson.team ?? null },
          }),
        );
      }
    } catch (err) {
      statuses.push({
        provider: "Slack",
        configured: true,
        connected: false,
        detail: err instanceof Error ? err.message : "Network error",
      });
    }
  }

  const notionToken = process.env.NOTION_TOKEN?.trim();
  if (!notionToken) {
    statuses.push({
      provider: "Notion",
      configured: false,
      connected: false,
      detail: "NOTION_TOKEN not set.",
    });
  } else {
    configuredProviders.push("Notion");
    try {
      const meRes = await fetchImpl("https://api.notion.com/v1/users/me", {
        headers: {
          Authorization: `Bearer ${notionToken}`,
          "Notion-Version": "2022-06-28",
        },
        signal: AbortSignal.timeout(7_000),
      });
      const meJson = (await meRes.json()) as { name?: string; message?: string };
      if (!meRes.ok) {
        statuses.push({
          provider: "Notion",
          configured: true,
          connected: false,
          detail: `Auth failed: ${meJson.message ?? meRes.status}`,
        });
      } else {
        const evidence = [`notion_integration:${meJson.name ?? "connected"}`];
        try {
          const searchRes = await fetchImpl("https://api.notion.com/v1/search", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${notionToken}`,
              "Notion-Version": "2022-06-28",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ page_size: 10 }),
            signal: AbortSignal.timeout(7_000),
          });
          if (searchRes.ok) {
            const sJson = (await searchRes.json()) as { results?: Array<{ object?: string }> };
            evidence.push(`accessible_objects:${sJson.results?.length ?? 0}`);
          }
        } catch {
          // Optional search failure does not invalidate authenticated workspace connection
        }
        statuses.push({
          provider: "Notion",
          configured: true,
          connected: true,
          detail: `Connected to Notion integration '${meJson.name ?? "bot"}'.`,
        });
        systemsFound.push(
          createAISystem({
            name: "Notion AI",
            description: `Live Notion workspace discovery via integration '${meJson.name ?? "bot"}'.`,
            vendor: "Notion",
            purpose: "Document drafting, workspace Q&A, and knowledge summarization",
            data_categories: ["internal_docs", "knowledge_base"],
            discovery_source: DiscoverySource.SAAS_SCAN,
            is_embedded: true,
            is_shadow: false,
            status: SystemStatus.DISCOVERED,
            risk_level: RiskLevel.LIMITED,
            eu_ai_act_category: "limited",
            evidence,
            tags: ["notion_live", "embedded-ai"],
            metadata: { connector: "notion_live", integration: meJson.name ?? null },
          }),
        );
      }
    } catch (err) {
      statuses.push({
        provider: "Notion",
        configured: true,
        connected: false,
        detail: err instanceof Error ? err.message : "Network error",
      });
    }
  }

  return {
    connector: "saas_api_live",
    configured_providers: configuredProviders,
    statuses,
    systems_found: systemsFound,
    scanned_at: new Date().toISOString(),
  };
}

