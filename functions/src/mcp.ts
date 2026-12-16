import { authenticate, handleIntake, INTAKE_PATH, MAX_BODY_BYTES } from "../../server/intake/handler.ts";
import { attachRenderedVideo, beginRenderedUpload } from "./video-storage.ts";
import { attachCampaignVideo } from "./video.ts";
import type { IntakeStore } from "../../server/intake/store.ts";

// Temporary preview access expires automatically; REST authentication is unchanged.
export const MCP_PREVIEW_UNTIL = Date.parse("2026-12-10T02:30:00Z");

// Mount this handler at /mcp inside campaignIntake. It uses the same token hashes
// and draft-only handler as the existing REST Action.
export async function handleCampaignMcp(
  method: string,
  headers: Record<string, string | undefined>,
  raw: string,
  tokens: Record<string, string>,
  store: IntakeStore,
  now: () => number = Date.now,
): Promise<{ status: number; body: unknown }> {
  if (method !== "POST") return { status: 405, body: { error: "Use POST" } };
  const token = headers["x-edtl-intake-token"];
  const tokenAssistant = authenticate(token ? `Bearer ${token}` : undefined, tokens);
  const assistant = tokenAssistant ?? (now() < MCP_PREVIEW_UNTIL ? "chatgpt" : null);
  if (!assistant)
    return { status: 401, body: { error: "Unauthorized" } };
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES)
    return { status: 413, body: { error: "Request too large" } };

  const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return { status: 400, body: { error: "Invalid JSON" } }; }
  const request = isObject(parsed) ? parsed : {};
  const rawId = request.id;
  const id = typeof rawId === "string" || typeof rawId === "number" || rawId === null ? rawId : undefined;
  const result = (value: unknown) => ({ status: 200, body: { jsonrpc: "2.0", id, result: value } });
  const error = (code: number, message: string) => ({ status: 200, body: { jsonrpc: "2.0", id, error: { code, message } } });
  if (request.jsonrpc !== "2.0" || typeof request.method !== "string" || (rawId !== undefined && id === undefined))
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
  }, {
    name: "attachCampaignVideo",
    description: "Save the completed HeyGen browser-playable video URL for owner review. No file download, storage upload, approval or publication. sourceUrl is a compatibility alias for playbackUrl.",
    inputSchema: { type: "object", additionalProperties: false,
      required: ["campaignId", "providerVideoId", "title", "caption", "script"],
      anyOf: [{required:["playbackUrl"]},{required:["sourceUrl"]}],
      properties: Object.fromEntries(["campaignId", "providerVideoId", "playbackUrl", "sourceUrl", "title", "caption", "script"].map(k => [k, {type:"string"}])) }
  }, ...(tokenAssistant ? [
    { name: "beginRenderedUpload", description: "Reserve a short-lived private Cloud Storage URL for an MP4 on a campaign you created. PUT the exact MP4 bytes with all returned headers.", inputSchema: { type: "object", required: ["campaignId", "bytes"], additionalProperties: false, properties: {campaignId: {type:"string"}, bytes: {type:"integer", minimum:12, maximum:104857600}} } },
    { name: "attachRenderedVideo", description: "Verify and attach an uploaded MP4 to an EDTL campaign. Saves for dashboard review only; does not send to Meta.", inputSchema: {type:"object", required:["campaignId","uploadId","title","caption","script"], additionalProperties:false, properties:Object.fromEntries(["campaignId","uploadId","title","caption","script"].map(k=>[k,{type:"string"}]))} },
  ] : [])] });
  if (request.method !== "tools/call") return error(-32601, "Method not found");
  const params = isObject(request.params) ? request.params : {};
  const args = params.arguments;
  if (!isObject(args)) return error(-32602, "Invalid arguments");
  if (params.name === "beginRenderedUpload" || params.name === "attachRenderedVideo") {
    if (!tokenAssistant) return error(-32602, "Unknown tool");
    try {
      const value = await (params.name === "beginRenderedUpload" ? beginRenderedUpload : attachRenderedVideo)(args, tokenAssistant);
      return result({content:[{type:"text",text:JSON.stringify(value)}],isError:false});
    } catch {
      return result({content:[{type:"text",text:"Rendered video request failed. Check campaign status, upload expiry and storage configuration."}],isError:true});
    }
  }
  if (params.name === "attachCampaignVideo") {
    try {
      const video = await attachCampaignVideo(args, assistant);
      return result({content:[{type:"text",text:JSON.stringify(video)}],isError:false});
    } catch (e) {
      return result({content:[{type:"text",text:e instanceof Error ? e.message : "Import failed"}],isError:true});
    }
  }
  if (params.name !== "submitCampaignBrief") return error(-32602, "Unknown tool");
  const intake = await handleIntake({
    method: "POST", path: INTAKE_PATH,
    headers: { "x-edtl-intake-token": token, "content-type": "application/json" },
    body: JSON.stringify({ idempotencyKey: args.idempotencyKey, brief: args.brief }),
  }, { store, tokens, trustedAssistant: tokenAssistant ? undefined : assistant });
  const successful = intake.status === 200 || intake.status === 201;
  return result({
    content: [{ type: "text", text: JSON.stringify({ httpStatus: intake.status, ...intake.body as object }) }],
    isError: !successful,
  });
}

