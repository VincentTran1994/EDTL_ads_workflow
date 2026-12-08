import { authenticate, handleIntake, INTAKE_PATH, MAX_BODY_BYTES } from "../../server/intake/handler.ts";
import type { IntakeStore } from "../../server/intake/store.ts";

// Mount this handler at /mcp inside campaignIntake. It uses the same token hashes
// and draft-only handler as the existing REST Action.
export async function handleCampaignMcp(
  method: string,
  headers: Record<string, string | undefined>,
  raw: string,
  tokens: Record<string, string>,
  store: IntakeStore,
): Promise<{ status: number; body: unknown }> {
  if (method !== "POST") return { status: 405, body: { error: "Use POST" } };
  const token = headers["x-edtl-intake-token"];
  if (!authenticate(token ? `Bearer ${token}` : undefined, tokens))
    return { status: 401, body: { error: "Unauthorized" } };
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES)
    return { status: 413, body: { error: "Request too large" } };

  let request: any;
  try { request = JSON.parse(raw); } catch { return { status: 400, body: { error: "Invalid JSON" } }; }
  const id = request?.id;
  const result = (value: unknown) => ({ status: 200, body: { jsonrpc: "2.0", id, result: value } });
  const error = (code: number, message: string) => ({ status: 200, body: { jsonrpc: "2.0", id, error: { code, message } } });
  if (request?.jsonrpc !== "2.0" || typeof request?.method !== "string")
    return error(-32600, "Invalid Request");
  if (id === undefined || id === null) return { status: 202, body: {} };

  if (request.method === "initialize") return result({
    protocolVersion: "2025-03-26",
    capabilities: { tools: {} },
    serverInfo: { name: "sevenfold-campaign-intake", version: "0.1.0" },
  });
  if (request.method === "ping") return result({});
  if (request.method === "tools/list") return result({ tools: [{
    name: "submitCampaignBrief",
    description: "Save one Sevenfold campaign brief as a draft for owner review. Does not approve, publish, or spend.",
    inputSchema: {
      type: "object", additionalProperties: false,
      required: ["idempotencyKey", "brief"],
      properties: {
        idempotencyKey: { type: "string", pattern: "^[A-Za-z0-9_-]{16,64}$" },
        brief: { type: "object", description: "CampaignBrief from the published OpenAPI schema" },
      },
    },
  }] });
  if (request.method !== "tools/call") return error(-32601, "Method not found");
  if (request.params?.name !== "submitCampaignBrief") return error(-32602, "Unknown tool");
  const args = request.params?.arguments;
  if (!args || typeof args !== "object" || Array.isArray(args)) return error(-32602, "Invalid arguments");
  const intake = await handleIntake({
    method: "POST", path: INTAKE_PATH,
    headers: { "x-edtl-intake-token": token, "content-type": "application/json" },
    body: JSON.stringify({ idempotencyKey: args.idempotencyKey, brief: args.brief }),
  }, { store, tokens });
  const successful = intake.status === 200 || intake.status === 201;
  return result({
    content: [{ type: "text", text: JSON.stringify({ httpStatus: intake.status, ...intake.body as object }) }],
    isError: !successful,
  });
}

