import fs from "node:fs";
import path from "node:path";
import {
  createAISystem,
  DiscoverySource,
  RiskLevel,
  SystemStatus,
  type AISystem,
} from "../models.js";

export interface LocalCodeFinding {
  file_path: string;
  line: number;
  matched_sdks: string[];
  models_hint: string[];
  confidence: number;
  snippet: string;
}

export interface LocalCodeScanResult {
  connector: "code_local_live";
  mode: "live";
  scan_root: string;
  files_inspected: number;
  findings: LocalCodeFinding[];
  systems_found: AISystem[];
  scanned_at: string;
}

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "data",
  "build",
  ".next",
  "__pycache__",
  ".venv",
  "venv",
  "coverage",
]);

const SCANNABLE_BASENAMES = new Set([
  "package.json",
  "requirements.txt",
  "pyproject.toml",
  "pipfile",
  "go.mod",
  "pom.xml",
  "build.gradle",
  "dockerfile",
  ".env.example",
  "docker-compose.yml",
]);

const SCANNABLE_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".java",
  ".rb",
]);

const SDK_SIGNATURES: Array<{ sdk: string; regex: RegExp; modelHint?: string }> = [
  { sdk: "openai", regex: /(?:from\s+["']openai["']|require\(["']openai["']\)|["']openai["']\s*:|import\s+openai\b|api\.openai\.com)/i, modelHint: "gpt-family" },
  { sdk: "anthropic", regex: /(@anthropic-ai\/sdk|\bimport\s+anthropic\b|["']anthropic["']\s*:|api\.anthropic\.com)/i, modelHint: "claude-family" },
  { sdk: "google-genai", regex: /(@google\/genai|google-generativeai|google-cloud-aiplatform|generativelanguage\.googleapis\.com)/i, modelHint: "gemini-family" },
  { sdk: "langchain", regex: /(@langchain\/core|\blangchain\b)/i },
  { sdk: "llamaindex", regex: /(\bllamaindex\b|\bllama-index\b)/i },
  { sdk: "huggingface", regex: /(@huggingface\/inference|\bhuggingface-hub\b|\bfrom\s+transformers\s+import\b)/i },
  { sdk: "cohere", regex: /(\bcohere-ai\b|["']cohere["']\s*:|api\.cohere\.ai)/i },
  { sdk: "mistralai", regex: /(@mistralai\/mistralai|\bmistralai\b|api\.mistral\.ai)/i },
  { sdk: "azure-openai", regex: /(\.openai\.azure\.com|@azure\/openai)/i, modelHint: "azure-gpt" },
  { sdk: "aws-bedrock", regex: /(bedrock-runtime|@aws-sdk\/client-bedrock-runtime)/i, modelHint: "bedrock-models" },
  { sdk: "ollama", regex: /(\bollama\b|localhost:11434)/i, modelHint: "local-llm" },
  { sdk: "vllm", regex: /\bvllm\b/i, modelHint: "local-llm" },
  { sdk: "pinecone", regex: /(@pinecone-database\/pinecone|\bpinecone-client\b)/i },
  { sdk: "chromadb", regex: /\bchromadb\b/i },
  { sdk: "groq", regex: /(\bgroq-sdk\b|api\.groq\.com)/i },
  { sdk: "openrouter", regex: /openrouter\.ai/i },
];

const MAX_FILES = 250;
const MAX_FILE_BYTES = 180_000;

function collectFiles(rootDir: string, currentDir: string, out: string[]): void {
  if (out.length >= MAX_FILES) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (out.length >= MAX_FILES) return;
    if (entry.isSymbolicLink()) continue;
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name.toLowerCase())) continue;
      collectFiles(rootDir, full, out);
    } else if (entry.isFile()) {
      const lower = entry.name.toLowerCase();
      const ext = path.extname(lower);
      if (SCANNABLE_BASENAMES.has(lower) || SCANNABLE_EXTS.has(ext)) {
        try {
          const stat = fs.statSync(full);
          if (stat.size <= MAX_FILE_BYTES) {
            out.push(full);
          }
        } catch {
          // Ignore unreadable file
        }
      }
    }
  }
}

export function resolveSafeScanRoot(subPath?: string): string {
  const baseRoot = path.resolve(process.env.CODE_SCAN_ROOT?.trim() || process.cwd());
  if (!subPath || !subPath.trim()) {
    return baseRoot;
  }
  const candidate = path.resolve(baseRoot, subPath.trim());
  const normalizedBase = baseRoot.endsWith(path.sep) ? baseRoot : baseRoot + path.sep;
  if (candidate !== baseRoot && !candidate.startsWith(normalizedBase)) {
    throw new Error("Scan path must stay within the configured workspace root directory.");
  }
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isDirectory()) {
    throw new Error("Target scan directory does not exist.");
  }
  return candidate;
}

export function runLiveLocalCodeScan(options?: { subPath?: string }): LocalCodeScanResult {
  const scanRoot = resolveSafeScanRoot(options?.subPath);
  const baseRoot = path.resolve(process.env.CODE_SCAN_ROOT?.trim() || process.cwd());
  const files: string[] = [];
  collectFiles(scanRoot, scanRoot, files);

  const findings: LocalCodeFinding[] = [];
  const allSdks = new Set<string>();
  const allModels = new Set<string>();

  for (const filePath of files) {
    let content: string;
    try {
      content = fs.readFileSync(filePath, "utf8");
    } catch {
      continue;
    }

    const relPath = path.relative(baseRoot, filePath).replace(/\\/g, "/");
    // Skip this connector's own signature table to avoid self-matching noise
    if (
      relPath === "src/connectors/localCode.ts" ||
      relPath === "src/connectors/github.ts" ||
      relPath === "src/connectors/apiTelemetry.ts" ||
      relPath === "src/connectors/saasCatalog.ts" ||
      relPath === "tests/inventorypulse.test.ts"
    ) {
      continue;
    }

    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (!line || line.trim().startsWith("//") || line.trim().startsWith("#")) continue;
      const matched: string[] = [];
      const models: string[] = [];
      for (const sig of SDK_SIGNATURES) {
        if (sig.regex.test(line)) {
          matched.push(sig.sdk);
          if (sig.modelHint) models.push(sig.modelHint);
          allSdks.add(sig.sdk);
          if (sig.modelHint) allModels.add(sig.modelHint);
        }
      }
      if (matched.length > 0 && findings.length < 100) {
        const isManifest = SCANNABLE_BASENAMES.has(path.basename(filePath).toLowerCase());
        findings.push({
          file_path: relPath,
          line: i + 1,
          matched_sdks: matched,
          models_hint: models,
          confidence: isManifest ? 92 : 80,
          snippet: line.trim().slice(0, 140),
        });
      }
    }
  }

  const systemsFound: AISystem[] = [];
  if (findings.length > 0) {
    const bySdk = new Map<string, LocalCodeFinding[]>();
    for (const f of findings) {
      for (const sdk of f.matched_sdks) {
        const list = bySdk.get(sdk) ?? [];
        list.push(f);
        bySdk.set(sdk, list);
      }
    }

    for (const [sdk, matches] of bySdk.entries()) {
      const avgConf = Math.round(matches.reduce((s, m) => s + m.confidence, 0) / matches.length);
      const uniqueFiles = Array.from(new Set(matches.map((m) => `${m.file_path}:${m.line}`))).slice(0, 8);
      const modelHints = Array.from(new Set(matches.flatMap((m) => m.models_hint)));
      systemsFound.push(
        createAISystem({
          name: `Local Code AI SDK: ${sdk}`,
          description: `Detected live reference to '${sdk}' across ${matches.length} source/manifest location(s) in workspace.`,
          vendor: sdk,
          purpose: "Detected SDK integration requiring owner review & classification",
          discovery_source: DiscoverySource.CODE_SCAN,
          risk_level: RiskLevel.UNKNOWN,
          status: SystemStatus.DISCOVERED,
          is_shadow: true,
          is_embedded: false,
          models_used: modelHints,
          tags: ["code_local_live", sdk],
          evidence: uniqueFiles.map((loc) => `local_code:${loc} (confidence ${avgConf}%)`),
          metadata: {
            connector: "code_local_live",
            sdk,
            confidence_score: avgConf,
            files_inspected: files.length,
          },
        }),
      );
    }
  }

  return {
    connector: "code_local_live",
    mode: "live",
    scan_root: path.relative(baseRoot, scanRoot) || ".",
    files_inspected: files.length,
    findings,
    systems_found: systemsFound,
    scanned_at: new Date().toISOString(),
  };
}
