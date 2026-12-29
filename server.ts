import cors from "cors";
import express, { type Request, type Response } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createAISystem,
  isRiskLevel,
  isSystemStatus,
  RiskLevel,
  SystemStatus,
} from "./src/models.js";
import { openApiSpec } from "./src/openapi.js";
import { InventoryRepository } from "./src/repository.js";
import { InventoryPulseService } from "./src/service.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, __dirname.endsWith("dist") ? "../public" : "public");

const app = express();
app.use(cors());
app.use(express.json());

let service = new InventoryPulseService(new InventoryRepository());

function parseBooleanParam(value: unknown, defaultValue: boolean): boolean {
  if (value === undefined || value === null || value === "") {
    return defaultValue;
  }
  const normalized = String(value).trim().toLowerCase();
  if (["true", "1", "yes"].includes(normalized)) return true;
  if (["false", "0", "no"].includes(normalized)) return false;
  return defaultValue;
}

function parseStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function seedDemoData(svc: InventoryPulseService): void {
  svc.register(
    createAISystem({
      name: "Official Customer Support Agent",
      owner: "CX Platform",
      department: "Customer Experience",
      vendor: "Internal",
      purpose: "Tier-1 support triage",
      risk_level: RiskLevel.LIMITED,
      status: SystemStatus.APPROVED,
      is_shadow: false,
      models_used: ["gpt-4o"],
      eu_ai_act_category: "limited",
      tags: ["approved", "production"],
    }),
  );

  svc.runContinuousPulse();

  const shadows = svc.listSystems(true);
  if (shadows.length > 0) {
    const target = shadows[0];
    svc.updateRisk(target.id, RiskLevel.LIMITED, "limited");
    const updated = svc.get(target.id);
    if (updated) {
      updated.owner = "Security / AI Governance";
      updated.is_shadow = false;
      updated.status = SystemStatus.UNDER_REVIEW;
      svc.repo.upsert(updated);
      svc.markAudited(updated.id);
    }
  }
}

if (process.env.SEED_DEMO !== "false") {
  seedDemoData(service);
}

app.get("/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    product: "InventoryPulse AI",
    brand: "Cloud Dynasty",
    tagline: "Beyond Boundaries. Beyond Time.",
  });
});

app.post("/systems", (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body.name !== "string" || !body.name.trim()) {
    res.status(422).json({ detail: "Field 'name' is required and cannot be empty" });
    return;
  }

  const rawRisk = body.risk_level ?? RiskLevel.UNKNOWN;
  if (!isRiskLevel(rawRisk)) {
    res.status(422).json({
      detail: `Invalid risk_level. Expected one of: ${Object.values(RiskLevel).join(", ")}`,
    });
    return;
  }

  const isShadow = Boolean(body.is_shadow ?? false);
  const system = createAISystem({
    name: body.name,
    description: typeof body.description === "string" ? body.description : null,
    owner: typeof body.owner === "string" && body.owner.trim() ? body.owner.trim() : null,
    department: typeof body.department === "string" ? body.department : null,
    vendor: typeof body.vendor === "string" ? body.vendor : null,
    purpose: typeof body.purpose === "string" ? body.purpose : null,
    risk_level: rawRisk,
    is_shadow: isShadow,
    is_embedded: Boolean(body.is_embedded ?? false),
    models_used: parseStringArray(body.models_used),
    tags: parseStringArray(body.tags),
    status: isShadow ? SystemStatus.SHADOW : SystemStatus.REGISTERED,
  });

  res.json(service.register(system));
});

app.get("/systems", (req: Request, res: Response) => {
  const shadowOnly = parseBooleanParam(req.query.shadow_only, false);
  const statusParam = req.query.status;
  let statusFilter: SystemStatus | undefined;

  if (statusParam !== undefined && statusParam !== "") {
    if (!isSystemStatus(statusParam)) {
      res.status(422).json({
        detail: `Invalid status. Expected one of: ${Object.values(SystemStatus).join(", ")}`,
      });
      return;
    }
    statusFilter = statusParam;
  }

  res.json(service.listSystems(shadowOnly, statusFilter));
});

app.get("/systems/:system_id", (req: Request, res: Response) => {
  const system = service.get(req.params.system_id);
  if (!system) {
    res.status(404).json({ detail: "System not found" });
    return;
  }
  res.json(system);
});

app.post("/systems/:system_id/audit", (req: Request, res: Response) => {
  const system = service.markAudited(req.params.system_id);
  if (!system) {
    res.status(404).json({ detail: "System not found" });
    return;
  }
  res.json(system);
});

app.patch("/systems/:system_id/risk", (req: Request, res: Response) => {
  const rawRisk = req.query.risk ?? (req.body as Record<string, unknown> | undefined)?.risk;
  if (!isRiskLevel(rawRisk)) {
    res.status(422).json({
      detail: `Query param 'risk' is required. Expected one of: ${Object.values(RiskLevel).join(", ")}`,
    });
    return;
  }

  const rawCategory =
    req.query.category ?? (req.body as Record<string, unknown> | undefined)?.category;
  const category = typeof rawCategory === "string" && rawCategory.trim() ? rawCategory.trim() : null;

  const system = service.updateRisk(req.params.system_id, rawRisk, category);
  if (!system) {
    res.status(404).json({ detail: "System not found" });
    return;
  }
  res.json(system);
});

app.post("/pulse", (req: Request, res: Response) => {
  const report = service.runContinuousPulse({
    include_code: parseBooleanParam(req.query.include_code, true),
    include_saas: parseBooleanParam(req.query.include_saas, true),
    include_api: parseBooleanParam(req.query.include_api, true),
  });
  res.json(report);
});

app.get("/snapshot", (_req: Request, res: Response) => {
  res.json(service.snapshot());
});

app.get("/audit/export", (_req: Request, res: Response) => {
  res.json(service.exportAuditJson());
});

app.get("/openapi.json", (_req: Request, res: Response) => {
  res.json(openApiSpec);
});

app.get("/docs", (_req: Request, res: Response) => {
  res.sendFile(path.join(publicDir, "docs.html"));
});

app.use(express.static(publicDir));

app.get("/", (_req: Request, res: Response) => {
  res.sendFile(path.join(publicDir, "index.html"));
});

export function resetService(): InventoryPulseService {
  service = new InventoryPulseService(new InventoryRepository());
  return service;
}

export { app, service };

const port = Number.parseInt(process.env.PORT ?? "3000", 10);
const host = process.env.HOST ?? "0.0.0.0";

if (process.env.NODE_ENV !== "test") {
  app.listen(port, host, () => {
    console.log(`InventoryPulse AI listening on http://${host}:${port}`);
    console.log(`API docs: http://${host}:${port}/docs`);
  });
}
