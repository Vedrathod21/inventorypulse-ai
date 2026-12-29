import {
  createAISystem,
  DiscoverySource,
  RiskLevel,
  SystemStatus,
  utcNowIso,
  type AISystem,
  type DiscoveryResult,
} from "./models.js";

export interface CodeSignal {
  name: string;
  path?: string;
  models?: string[];
  owner?: string | null;
  is_shadow?: boolean;
  evidence?: string[];
}

export interface SaaSSignal {
  name: string;
  vendor?: string;
  is_embedded?: boolean;
  is_shadow?: boolean;
  purpose?: string;
  data_categories?: string[];
  owner?: string | null;
}

export interface TelemetrySignal {
  name: string;
  endpoints?: string[];
  models?: string[];
  is_shadow?: boolean;
  owner?: string | null;
}

export class CodeScanDiscovery {
  scan(repoSignals?: CodeSignal[]): DiscoveryResult {
    const defaultSignals: CodeSignal[] = [
      {
        name: "Internal RAG Chatbot (unregistered)",
        path: "services/support/rag_bot.py",
        models: ["gpt-4o-mini", "text-embedding-3-small"],
        owner: null,
        is_shadow: true,
        evidence: ["openai import", "vector store calls"],
      },
      {
        name: "HR Resume Ranker",
        path: "apps/hr/ranking.py",
        models: ["claude-3-haiku"],
        owner: "hr-platform",
        is_shadow: true,
        evidence: ["anthropic SDK", "candidate scoring"],
      },
    ];
    const signals = repoSignals ?? defaultSignals;
    const systems: AISystem[] = signals.map((s) =>
      createAISystem({
        name: s.name,
        description: `Detected in code path: ${s.path ?? "unknown"}`,
        owner: s.owner ?? null,
        models_used: s.models ?? [],
        discovery_source: DiscoverySource.CODE_SCAN,
        is_shadow: s.is_shadow ?? true,
        status: SystemStatus.SHADOW,
        risk_level: RiskLevel.LIMITED,
        evidence: [...(s.evidence ?? []), `scanned_at:${utcNowIso()}`],
        tags: ["code-scan", "shadow-ai"],
        eu_ai_act_category: (s.is_shadow ?? true) ? "limited" : null,
      }),
    );
    return {
      source: DiscoverySource.CODE_SCAN,
      systems_found: systems,
      scanned_at: utcNowIso(),
      notes: `Scanned ${signals.length} code signals`,
      confidence: 0.85,
    };
  }
}

export class SaaSScanDiscovery {
  scan(vendorSignals?: SaaSSignal[]): DiscoveryResult {
    const defaultSignals: SaaSSignal[] = [
      {
        name: "Salesforce Einstein Summaries",
        vendor: "Salesforce",
        is_embedded: true,
        is_shadow: true,
        purpose: "Email & case summarization",
        data_categories: ["customer_communication", "crm_data"],
      },
      {
        name: "Notion AI Workspace",
        vendor: "Notion",
        is_embedded: true,
        is_shadow: true,
        purpose: "Document generation and Q&A",
        data_categories: ["internal_docs", "knowledge_base"],
      },
      {
        name: "GitHub Copilot Org",
        vendor: "GitHub / Microsoft",
        is_embedded: true,
        is_shadow: false,
        purpose: "Code completion",
        data_categories: ["source_code"],
        owner: "Engineering",
      },
    ];
    const signals = vendorSignals ?? defaultSignals;
    const systems: AISystem[] = signals.map((s) => {
      const isShadow = s.is_shadow ?? true;
      return createAISystem({
        name: s.name,
        vendor: s.vendor ?? null,
        purpose: s.purpose ?? null,
        owner: s.owner ?? null,
        data_categories: s.data_categories ?? [],
        discovery_source: DiscoverySource.SAAS_SCAN,
        is_shadow: isShadow,
        is_embedded: s.is_embedded ?? true,
        status: isShadow ? SystemStatus.SHADOW : SystemStatus.DISCOVERED,
        risk_level: RiskLevel.LIMITED,
        evidence: [`saas_scan:${utcNowIso()}`, `vendor:${s.vendor ?? "unknown"}`],
        tags: ["saas", "embedded-ai"],
        eu_ai_act_category: "limited",
      });
    });
    return {
      source: DiscoverySource.SAAS_SCAN,
      systems_found: systems,
      scanned_at: utcNowIso(),
      notes: `Scanned ${signals.length} SaaS AI features`,
      confidence: 0.9,
    };
  }
}

export class APITelemetryDiscovery {
  scan(telemetry?: TelemetrySignal[]): DiscoveryResult {
    const defaultSignals: TelemetrySignal[] = [
      {
        name: "Unknown OpenAI Proxy",
        endpoints: ["api.openai.com/v1/chat/completions"],
        models: ["gpt-4o"],
        is_shadow: true,
      },
      {
        name: "Internal Embedding Service",
        endpoints: ["embeddings.internal.corp/v1"],
        models: ["text-embedding-3-large"],
        is_shadow: false,
        owner: "Platform",
      },
    ];
    const signals = telemetry ?? defaultSignals;
    const systems: AISystem[] = signals.map((s) => {
      const isShadow = s.is_shadow ?? true;
      return createAISystem({
        name: s.name,
        endpoints: s.endpoints ?? [],
        models_used: s.models ?? [],
        owner: s.owner ?? null,
        discovery_source: DiscoverySource.API_TELEMETRY,
        is_shadow: isShadow,
        status: isShadow ? SystemStatus.SHADOW : SystemStatus.DISCOVERED,
        risk_level: RiskLevel.UNKNOWN,
        evidence: [`telemetry:${utcNowIso()}`, ...(s.endpoints ?? [])],
        tags: ["api-telemetry"],
      });
    });
    return {
      source: DiscoverySource.API_TELEMETRY,
      systems_found: systems,
      scanned_at: utcNowIso(),
      notes: "API destination + model header analysis",
      confidence: 0.75,
    };
  }
}

export class ShadowAIDetector {
  readonly code = new CodeScanDiscovery();
  readonly saas = new SaaSScanDiscovery();
  readonly api = new APITelemetryDiscovery();

  runPulse(options?: {
    include_code?: boolean;
    include_saas?: boolean;
    include_api?: boolean;
  }): DiscoveryResult[] {
    const includeCode = options?.include_code ?? true;
    const includeSaas = options?.include_saas ?? true;
    const includeApi = options?.include_api ?? true;
    const results: DiscoveryResult[] = [];
    if (includeCode) {
      results.push(this.code.scan());
    }
    if (includeSaas) {
      results.push(this.saas.scan());
    }
    if (includeApi) {
      results.push(this.api.scan());
    }
    return results;
  }
}
