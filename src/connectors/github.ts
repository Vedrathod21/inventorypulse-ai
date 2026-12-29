import {
  createAISystem,
  DiscoverySource,
  RiskLevel,
  SystemStatus,
  type AISystem,
} from "../models.js";

export interface GitHubScanFinding {
  file_path: string;
  matched_sdks: string[];
  models_hint: string[];
  confidence: number;
}

export interface GitHubScanResult {
  connector: "github_live";
  mode: "live";
  authenticated: boolean;
  repository: string;
  branch: string;
  files_inspected: number;
  findings: GitHubScanFinding[];
  systems_found: AISystem[];
  scanned_at: string;
}

export class ConnectorNotConfiguredError extends Error {
  readonly status = 503;

  constructor(message: string) {
    super(message);
    this.name = "ConnectorNotConfiguredError";
  }
}

const AI_SDK_PATTERNS: Array<{ sdk: string; regex: RegExp; modelHint?: string }> = [
  { sdk: "openai", regex: /["']?openai["']?(?=[\s>=<:~^"',;]|$)/i, modelHint: "gpt-family" },
  { sdk: "anthropic", regex: /(@anthropic-ai\/sdk|\banthropic\b)/i, modelHint: "claude-family" },
  { sdk: "google-genai", regex: /(@google\/genai|google-generativeai|google-cloud-aiplatform)/i, modelHint: "gemini-family" },
  { sdk: "langchain", regex: /(@langchain\/core|\blangchain\b)/i },
  { sdk: "llamaindex", regex: /\bllamaindex\b|\bllama-index\b/i },
  { sdk: "huggingface", regex: /(@huggingface\/inference|\btransformers\b|\bhuggingface-hub\b)/i },
  { sdk: "cohere", regex: /\bcohere\b|\bcohere-ai\b/i },
  { sdk: "mistralai", regex: /(@mistralai\/mistralai|\bmistralai\b)/i },
  { sdk: "pytorch", regex: /\btorch\b/i },
  { sdk: "tensorflow", regex: /\btensorflow\b/i },
  { sdk: "pinecone", regex: /(@pinecone-database\/pinecone|\bpinecone-client\b)/i },
  { sdk: "chromadb", regex: /\bchromadb\b/i },
  { sdk: "weaviate", regex: /\bweaviate-client\b|\bweaviate-ts-client\b/i },
  { sdk: "ollama", regex: /\bollama\b/i },
  { sdk: "vllm", regex: /\bvllm\b/i },
];

const MANIFEST_BASENAMES = new Set([
  "package.json",
  "requirements.txt",
  "pyproject.toml",
  "pipfile",
  "go.mod",
  "pom.xml",
  "build.gradle",
  "dockerfile",
  ".env.example",
]);

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const BRANCH_PATTERN = /^[A-Za-z0-9_.\-/]+$/;

export function detectAiSdksInContent(content: string): {
  sdks: string[];
  modelsHint: string[];
} {
  const sdks: string[] = [];
  const models = new Set<string>();
  for (const p of AI_SDK_PATTERNS) {
    if (p.regex.test(content)) {
      sdks.push(p.sdk);
      if (p.modelHint) models.add(p.modelHint);
    }
  }
  return { sdks, modelsHint: Array.from(models) };
}

export async function runLiveGitHubScan(options?: {
  repo?: string;
  branch?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<GitHubScanResult> {
  const token = (options?.token ?? process.env.GITHUB_TOKEN ?? "").trim();
  const repo = (options?.repo ?? process.env.GITHUB_REPO ?? "").trim();
  const explicitBranch = (options?.branch ?? process.env.GITHUB_BRANCH ?? "").trim();

  if (!repo) {
    throw new ConnectorNotConfiguredError(
      "GitHub repository not specified. Pass 'repo' (owner/repo) for public repositories or set GITHUB_REPO (plus GITHUB_TOKEN for private repos) in server environment variables.",
    );
  }

  // Strict validation prevents SSRF / path injection against api.github.com
  if (!REPO_PATTERN.test(repo)) {
    throw new Error("Invalid GITHUB_REPO format. Expected 'owner/repo'.");
  }
  if (explicitBranch && (!BRANCH_PATTERN.test(explicitBranch) || explicitBranch.includes(".."))) {
    throw new Error("Invalid branch name.");
  }

  const doFetch = options?.fetchImpl ?? fetch;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "InventoryPulse-AI-Connector/2.6",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let branch = explicitBranch || "main";
  if (!explicitBranch) {
    try {
      const repoMetaRes = await doFetch(`https://api.github.com/repos/${repo}`, {
        headers,
        signal: AbortSignal.timeout(8_000),
      });
      if (repoMetaRes.ok) {
        const meta = (await repoMetaRes.json()) as { default_branch?: string };
        if (meta.default_branch && BRANCH_PATTERN.test(meta.default_branch) && !meta.default_branch.includes("..")) {
          branch = meta.default_branch;
        }
      }
    } catch {
      // Fallback to main if repo metadata lookup fails
    }
  }

  const treeUrl = `https://api.github.com/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`;
  const treeRes = await doFetch(treeUrl, {
    headers,
    signal: AbortSignal.timeout(10_000),
  });

  if (!treeRes.ok) {
    if (!token && (treeRes.status === 401 || treeRes.status === 403 || treeRes.status === 404)) {
      throw new Error(
        `GitHub tree lookup failed (HTTP ${treeRes.status}). Public repositories scan without a token; for private repositories or higher rate limits, set GITHUB_TOKEN in server environment variables.`,
      );
    }
    throw new Error(`GitHub tree lookup failed (HTTP ${treeRes.status}). Check repository name, branch, and token scope.`);
  }

  const treeJson = (await treeRes.json()) as {
    tree?: Array<{ path?: string; type?: string; size?: number }>;
  };

  const candidates = (treeJson.tree ?? [])
    .filter((entry) => {
      if (entry.type !== "blob" || typeof entry.path !== "string") return false;
      if ((entry.size ?? 0) > 250_000) return false;
      const base = entry.path.split("/").pop()?.toLowerCase() ?? "";
      return MANIFEST_BASENAMES.has(base);
    })
    .slice(0, 15);

  const findings: GitHubScanFinding[] = [];
  const allSdks = new Set<string>();
  const allModels = new Set<string>();

  for (const item of candidates) {
    const filePath = item.path!;
    const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
    const fileUrl = `https://api.github.com/repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;
    const fileRes = await doFetch(fileUrl, {
      headers,
      signal: AbortSignal.timeout(8_000),
    });
    if (!fileRes.ok) continue;

    const fileJson = (await fileRes.json()) as {
      content?: string;
      encoding?: string;
    };
    if (fileJson.encoding !== "base64" || typeof fileJson.content !== "string") continue;

    const decoded = Buffer.from(fileJson.content.replace(/\s+/g, ""), "base64").toString("utf8");
    const { sdks, modelsHint } = detectAiSdksInContent(decoded);
    if (sdks.length > 0) {
      const confidence = Math.min(98, 70 + sdks.length * 8);
      findings.push({
        file_path: filePath,
        matched_sdks: sdks,
        models_hint: modelsHint,
        confidence,
      });
      for (const s of sdks) allSdks.add(s);
      for (const m of modelsHint) allModels.add(m);
    }
  }

  const systemsFound: AISystem[] = [];
  if (findings.length > 0) {
    const avgConfidence = Math.round(
      findings.reduce((sum, f) => sum + f.confidence, 0) / findings.length,
    );
    systemsFound.push(
      createAISystem({
        name: `GitHub AI Stack: ${repo}`,
        description: `Live GitHub manifest scan across ${candidates.length} file(s) detected AI SDK dependencies.`,
        vendor: "GitHub / Internal",
        purpose: "Unclassified repository AI integration (review required)",
        discovery_source: DiscoverySource.CODE_SCAN,
        risk_level: RiskLevel.UNKNOWN,
        status: SystemStatus.SHADOW,
        is_shadow: true,
        is_embedded: false,
        models_used: Array.from(allModels),
        tags: ["github_live", "needs_triage", ...Array.from(allSdks).slice(0, 6)],
        evidence: findings.map(
          (f) => `${f.file_path} [${f.matched_sdks.join(", ")}] (confidence ${f.confidence}%)`,
        ),
        metadata: {
          connector: "github_live",
          repository: repo,
          branch,
          confidence_score: avgConfidence,
          files_inspected: candidates.length,
        },
      }),
    );
  }

  return {
    connector: "github_live",
    mode: "live",
    authenticated: Boolean(token),
    repository: repo,
    branch,
    files_inspected: candidates.length,
    findings,
    systems_found: systemsFound,
    scanned_at: new Date().toISOString(),
  };
}
