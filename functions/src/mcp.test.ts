import { test } from "node:test";
import assert from "node:assert/strict";
import { handleCampaignMcp, MCP_PREVIEW_UNTIL } from "./mcp.ts";
import { MemoryIntakeStore } from "../../server/intake/store.ts";
import { handleIntake, sha256Hex } from "../../server/intake/handler.ts";

const tokens = { chatgpt: sha256Hex("test-token-0123456789abcdef") };
const store = new MemoryIntakeStore();
const request = (id: number, method: string, params?: object) => JSON.stringify({ jsonrpc: "2.0", id, method, params });
const before = () => MCP_PREVIEW_UNTIL - 1000;
const after = () => MCP_PREVIEW_UNTIL + 1000;
type McpResult = { protocolVersion: string; tools: { name: string; inputSchema: { required?: string[]; anyOf?: unknown } }[]; isError: boolean };
const result = (response: { body: unknown }) => (response.body as { result: McpResult }).result;

test("temporary MCP discovery is public but expires", async () => {
  const initialize = await handleCampaignMcp("POST", {}, request(1, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } }), tokens, store, before);
  assert.equal(initialize.status, 200);
  assert.equal(result(initialize).protocolVersion, "2025-03-26");
  const listed = await handleCampaignMcp("POST", {}, request(2, "tools/list"), tokens, store, before);
  assert.deepEqual(result(listed).tools.map((tool) => tool.name), ["submitCampaignBrief", "attachCampaignVideo"]);
  assert.deepEqual(result(listed).tools[0].inputSchema.required, ["idempotencyKey", "brief"]);
  assert.ok(result(listed).tools[1].inputSchema.anyOf);
  assert.equal((await handleCampaignMcp("POST", {}, request(3, "tools/list"), tokens, store, after)).status, 401);
});

test("preview MCP can save a draft; REST remains authenticated", async () => {
  const brief = { schemaVersion: 1, audience: "retail", objective: "sales", products: ["jumbo_toilet_tissue"], tone: "friendly", cta: { type: "buy_online", destinationUrl: "https://edtlenterprise.com" }, geo: { zip: "30548" }, campaignDate: "2026-12-20" };
  const body = request(4, "tools/call", { name: "submitCampaignBrief", arguments: { idempotencyKey: "preview-test-00000001", brief } });
  const response = await handleCampaignMcp("POST", {}, body, tokens, store, before);
  assert.equal(response.status, 200);
  assert.equal(result(response).isError, false);
  assert.equal(store.records.size, 1);
  assert.equal([...store.records.values()][0].source.assistant, "chatgpt");
  const rest = await handleIntake({ method: "POST", path: "/v1/campaign-briefs", headers: { "content-type": "application/json" }, body: JSON.stringify({ idempotencyKey: "rest-test-000000001", brief }) }, { store, tokens });
  assert.equal(rest.status, 401);
  assert.equal((await handleCampaignMcp("POST", {}, body, tokens, store, after)).status, 401);
});
test("rendered upload tools require a real intake token and validate IDs before cloud access", async () => {
  const auth = {"x-edtl-intake-token":"test-token-0123456789abcdef"};
  const listed = await handleCampaignMcp("POST", auth, request(5,"tools/list"), tokens, store, after);
  assert.ok(result(listed).tools.some(t => t.name === "beginRenderedUpload"));
  const invalid = await handleCampaignMcp("POST", auth, request(6,"tools/call",{name:"beginRenderedUpload",arguments:{campaignId:"../other",bytes:50}}), tokens, store, after);
  assert.equal(result(invalid).isError,true);
});
