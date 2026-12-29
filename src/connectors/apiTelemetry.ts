import {
  createAISystem,
  DiscoverySource,
  RiskLevel,
  SystemStatus,
  type AISystem,
} from "../models.js";

interface ProviderSignature {
  provider: string;
  systemName: string;
  regex: RegExp;
  modelHint?: string;
}

const AI_PROVIDER_ENDPOINTS: ProviderSignature[] = [
  { provider: "OpenAI", systemName: "OpenAI API Gateway Traffic", regex: /\bapi\.openai\.com\b/i, modelHint: "gpt-family" },
  { provider: "Anthropic", systemName: "Anthropic API Traffic", regex: /\bapi\.anthropic\.com\b/i, modelHint: "claude-family" },
  { provider: "Google Gemini", systemName: "Google Gemini API Traffic", regex: /\bgenerativelanguage\.googleapis\.com\b|\baiplatform\.googleapis\.com\b/i, modelHint: "gemini-family" },
  { provider: "Azure OpenAI", systemName: "Azure OpenAI Endpoint Traffic", regex: /[a-z0-9-]+\.openai\.azure\.com\b/i, modelHint: "azure-gpt" },
  { provider: "AWS Bedrock", systemName: "AWS Bedrock Runtime Traffic", regex: /\bbedrock-runtime\.[a-z0-9-]+\.amazonaws\.com\b/i, modelHint: "bedrock-models" },
  { provider: "Cohere", systemName: "Cohere API Traffic", regex: /\bapi\.cohere\.(?:ai|com)\b/i },
  { provider: "Mistral", systemName: "Mistral API Traffic", regex: /\bapi\.mistral\.ai\b/i, modelHint: "mistral-family" },
  { provider: "Groq", systemName: "Groq Inference API Traffic", regex: /\bapi\.groq\.com\b/i },
  { provider: "Together AI", systemName: "Together AI Inference Traffic", regex: /\bapi\.together\.xyz\b/i },
  { provider: "OpenRouter", systemName: "OpenRouter Proxy Traffic", regex: /\bopenrouter\.ai\b/i },
  { provider: "Perplexity", systemName: "Perplexity API Traffic", regex: /\bapi\.perplexity\.ai\b/i },
  { provider: "DeepSeek", systemName: "DeepSeek API Traffic", regex: /\bapi\.deepseek\.com\b/i },
  { provider: "Fireworks AI", systemName: "Fireworks AI Traffic", regex: /\bapi\.fireworks\.ai\b/i },
  { provider: "Replicate", systemName: "Replicate Model API Traffic", regex: /\bapi\.replicate\.com\b/i },
  { provider: "Hugging Face", systemName: "Hugging Face Inference Traffic", regex: /\bapi-inference\.huggingface\.co\b/i },
];

const MODEL_TOKEN_REGEX = /\b(gpt-4o(?:-mini)?|gpt-4-turbo|gpt-3\.5-turbo|o1(?:-mini)?|o3(?:-mini)?|claude-3(?:\.5)?-(?:opus|sonnet|haiku)|gemini-(?:1\.5|2\.0|2\.5)-(?:pro|flash)|mistral-(?:large|small)|llama-3(?:\.\d)?-\d+b|deepseek-(?:chat|r1))\b/gi;

export interface TelemetryFinding {
  provider: string;
  endpoint_matches: string[];
  models_detected: string[];
  hit_count: number;
  confidence: number;
}

export interface TelemetryScanResult {
  connector: "telemetry_log_live";
  mode: "live";
  lines_inspected: number;
  findings: TelemetryFinding[];
  systems_found: AISystem[];
  scanned_at: string;
}

export function analyzeTelemetryLogs(rawLogs: string): TelemetryScanResult {
  const lines = rawLogs
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 2000);

  const grouped = new Map<
    string,
    {
      sig: ProviderSignature;
      endpoints: Set<string>;
      models: Set<string>;
      hits: number;
    }
  >();

  for (const line of lines) {
    for (const sig of AI_PROVIDER_ENDPOINTS) {
      const m = line.match(sig.regex);
      if (!m) continue;
      let bucket = grouped.get(sig.provider);
      if (!bucket) {
        bucket = {
          sig,
          endpoints: new Set(),
          models: new Set(sig.modelHint ? [sig.modelHint] : []),
          hits: 0,
        };
        grouped.set(sig.provider, bucket);
      }
      bucket.hits += 1;
      bucket.endpoints.add(m[0].toLowerCase());

      // Capture full model identifiers when present in log payloads
      MODEL_TOKEN_REGEX.lastIndex = 0;
      let modelMatch: RegExpExecArray | null;
      while ((modelMatch = MODEL_TOKEN_REGEX.exec(line)) !== null) {
        bucket.models.add(modelMatch[1].toLowerCase());
      }
    }
  }

  const findings: TelemetryFinding[] = [];
  const systemsFound: AISystem[] = [];

  for (const bucket of grouped.values()) {
    const confidence = Math.min(96, 78 + bucket.hits * 3);
    const endpoints = Array.from(bucket.endpoints).slice(0, 8);
    const models = Array.from(bucket.models).slice(0, 8);

    findings.push({
      provider: bucket.sig.provider,
      endpoint_matches: endpoints,
      models_detected: models,
      hit_count: bucket.hits,
      confidence,
    });

    systemsFound.push(
      createAISystem({
        name: bucket.sig.systemName,
        description: `Detected ${bucket.hits} outbound API gateway/proxy log reference(s) to ${bucket.sig.provider}.`,
        vendor: bucket.sig.provider,
        endpoints,
        models_used: models,
        discovery_source: DiscoverySource.API_TELEMETRY,
        is_shadow: true,
        is_embedded: false,
        status: SystemStatus.SHADOW,
        risk_level: RiskLevel.UNKNOWN,
        evidence: [
          `telemetry_hits:${bucket.hits}`,
          ...endpoints.map((e) => `endpoint:${e}`),
          `confidence:${confidence}%`,
        ],
        tags: ["telemetry_log_live", "shadow-ai"],
        metadata: {
          connector: "telemetry_log_live",
          hit_count: bucket.hits,
          confidence_score: confidence,
        },
      }),
    );
  }

  return {
    connector: "telemetry_log_live",
    mode: "live",
    lines_inspected: lines.length,
    findings,
    systems_found: systemsFound,
    scanned_at: new Date().toISOString(),
  };
}
