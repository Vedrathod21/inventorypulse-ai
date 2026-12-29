export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "InventoryPulse AI",
    description: "Continuous Shadow AI Discovery + Audit-Ready AI System Register · Cloud Dynasty",
    version: "1.0.0",
  },
  paths: {
    "/health": {
      get: {
        summary: "Health check",
        responses: { "200": { description: "Service health status" } },
      },
    },
    "/systems": {
      get: {
        summary: "List AI systems",
        parameters: [
          { name: "shadow_only", in: "query", schema: { type: "boolean", default: false } },
          {
            name: "status",
            in: "query",
            schema: {
              type: "string",
              enum: [
                "discovered",
                "registered",
                "under_review",
                "approved",
                "restricted",
                "retired",
                "shadow",
              ],
            },
          },
        ],
        responses: { "200": { description: "Array of AISystem records" } },
      },
      post: {
        summary: "Register an AI system",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name"],
                properties: {
                  name: { type: "string" },
                  description: { type: "string", nullable: true },
                  owner: { type: "string", nullable: true },
                  department: { type: "string", nullable: true },
                  vendor: { type: "string", nullable: true },
                  purpose: { type: "string", nullable: true },
                  risk_level: {
                    type: "string",
                    enum: ["minimal", "limited", "high", "unacceptable", "unknown"],
                    default: "unknown",
                  },
                  is_shadow: { type: "boolean", default: false },
                  is_embedded: { type: "boolean", default: false },
                  models_used: { type: "array", items: { type: "string" } },
                  tags: { type: "array", items: { type: "string" } },
                },
              },
            },
          },
        },
        responses: { "200": { description: "Registered or merged AISystem" } },
      },
    },
    "/systems/{system_id}": {
      get: {
        summary: "Get AI system by ID",
        parameters: [{ name: "system_id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "AISystem record" },
          "404": { description: "System not found" },
        },
      },
    },
    "/systems/{system_id}/audit": {
      post: {
        summary: "Mark AI system as audited",
        parameters: [{ name: "system_id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Updated AISystem record" },
          "404": { description: "System not found" },
        },
      },
    },
    "/systems/{system_id}/risk": {
      patch: {
        summary: "Update AI system risk classification",
        parameters: [
          { name: "system_id", in: "path", required: true, schema: { type: "string" } },
          {
            name: "risk",
            in: "query",
            required: true,
            schema: {
              type: "string",
              enum: ["minimal", "limited", "high", "unacceptable", "unknown"],
            },
          },
          { name: "category", in: "query", schema: { type: "string" } },
        ],
        responses: {
          "200": { description: "Updated AISystem record" },
          "404": { description: "System not found" },
        },
      },
    },
    "/pulse": {
      post: {
        summary: "Run continuous Shadow AI discovery pulse",
        parameters: [
          { name: "include_code", in: "query", schema: { type: "boolean", default: true } },
          { name: "include_saas", in: "query", schema: { type: "boolean", default: true } },
          { name: "include_api", in: "query", schema: { type: "boolean", default: true } },
        ],
        responses: { "200": { description: "PulseReport result" } },
      },
    },
    "/snapshot": {
      get: {
        summary: "Get inventory snapshot",
        responses: { "200": { description: "InventorySnapshot summary" } },
      },
    },
    "/audit/export": {
      get: {
        summary: "Export audit-ready JSON",
        responses: { "200": { description: "Audit export payload" } },
      },
    },
  },
};
