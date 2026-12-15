import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { handleCampaignRead } from "./campaign-read.ts";

const token = "A".repeat(43);
const hash = createHash("sha256").update(token).digest("hex");
const id = "bc2771ff-7ec6-406c-ab75-c61c92193ee6";
const request = (method: string, params?: unknown) => JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
const call = (args: object = {}, name = "readCampaignSummary") =>
  request("tools/call", { name, arguments: args });
function fixture(record: Record<string, unknown> | null = null) {
  const reads: string[] = [];
  const run = (raw: string, auth: string | undefined = token, expected = hash) =>
    handleCampaignRead("POST", auth, raw, expected, {
      async countDrafts() { reads.push("count"); return 7; },
      async getStatus(key) { reads.push(key); return record; },
    });
  return { reads, run };
}
function summary(body: unknown) {
  return JSON.parse((body as { result: { content: { text: string }[] } }).result.content[0].text);
}

test("fails closed without the separate read credential", async () => {
  const f = fixture();
  assert.equal((await f.run(call(), "")).status, 401);
  assert.equal((await f.run(call(), "B".repeat(43))).status, 401);
  assert.equal((await f.run(call(), token, "")).status, 503);
  assert.deepEqual(f.reads, []);
});

test("advertises one read-only tool and rejects write tools and collection overrides", async () => {
  const f = fixture();
  const listed = (await f.run(request("tools/list"))).body as { result: { tools: { name: string, annotations: { readOnlyHint: boolean }}[] } };
  assert.deepEqual(listed.result.tools.map(t => [t.name, t.annotations.readOnlyHint]), [["readCampaignSummary", true]]);
  for (const body of [call({}, "submitCampaignBrief"), call({}, "attachCampaignVideo"),
    call({ collection: "settings" }), call({ campaignId: "../settings/example" })]) {
    assert.equal(((await f.run(body)).body as { error: { code: number } }).error.code, -32602);
  }
  assert.deepEqual(f.reads, []);
});

test("aggregates by default and returns only the approved status fields for one campaign", async () => {
  const f = fixture({ status: "accepted", updatedAt: 0,
    approvals: { campaign: "approved", paidLaunch: "disabled" },
    brief: { internal: "do not return", objective: "leads", audience: "b2b",
      products: ["hardwound_paper_towels", "private"], campaignDate: "2026-12-20",
      cta: { type: "request_quote", destinationUrl: "do not return" },
      geo: { region: "Atlanta metro", zip: "30548", radiusMiles: 30, venueTypes: ["restaurant", "office"], private: "do not return" } }, video: { playbackUrl: "do not return" }, ownerNote: "do not return" });
  assert.deepEqual(summary((await f.run(call())).body), { draftCount: 7 });
  assert.deepEqual(f.reads, ["count"]);
  assert.deepEqual(summary((await f.run(call({ campaignId: id }))).body), {
    draftCount: 7,
    campaign: { id, status: "accepted", campaignApproval: "approved", updatedAt: "1970-01-01T00:00:00.000Z",
      targeting: { audience: "b2b", objective: "leads", products: ["hardwound_paper_towels"], callToAction: "request_quote",
        campaignDate: "2026-12-20", plannedGeography: { region: "Atlanta metro", zip: "30548", radiusMiles: 30, venueTypes: ["restaurant", "office"] } } },
  });
  assert.deepEqual(f.reads, ["count", "count", id]);
});

test("reports missing campaigns without inventing a status", async () => {
  const f = fixture();
  assert.deepEqual(summary((await f.run(call({ campaignId: id }))).body), { draftCount: 7, campaign: null });
});

test("does not disclose backend failure details", async () => {
  const res = await handleCampaignRead("POST", token, call(), hash, {
    async countDrafts() { throw new Error("internal Firestore details"); },
    async getStatus() { return null; },
  });
  assert.deepEqual((res.body as { result: unknown }).result, {
    content: [{ type: "text", text: "Could not read campaign data." }], isError: true,
  });
});

test("supports separate existing and cloud credentials and fails closed on invalid config", async () => {
  const f = fixture();
  const cloud = "C".repeat(43);
  const cloudHash = createHash("sha256").update(cloud).digest("hex");
  const both = `${hash},${cloudHash}`;
  assert.equal((await f.run(call(), token, both)).status, 200);
  assert.equal((await f.run(call(), cloud, both)).status, 200);
  assert.equal((await f.run(call(), "D".repeat(43), both)).status, 401);
  assert.equal((await f.run(call(), token, `${hash},invalid`)).status, 503);
  assert.equal((await f.run(call(), token, `${both},${hash}`)).status, 503);
  assert.equal((await f.run(call(), token, cloudHash)).status, 401);
  assert.equal((await f.run(call(), cloud, cloudHash)).status, 200);
  assert.deepEqual(f.reads, ["count", "count", "count"]);
});

test("Facebook activity is scoped, read-only, and labels unconfirmed status", async () => {
  let reads = 0;
  const reader = {
    async countDrafts() { return 0; }, async getStatus() { return null; },
    async getFacebookActivity() {
      reads++;
      return [{ kind: "photo", sourceId: id, status: "pending_review", syncUnconfirmed: true,
        mediaUrl: "must not return", credential: "must not return", reactions: 0 }];
    },
  };
  const run = (raw: string, auth = token) => handleCampaignRead("POST", auth, raw, hash, reader);
  assert.equal((await run(call({}, "readFacebookActivity"), "")).status, 401);
  await run(call({ collection: "customers" }, "readFacebookActivity"));
  assert.equal(reads, 0);
  const { activity } = summary((await run(call({}, "readFacebookActivity"))).body);
  assert.equal(activity[0].status, "pending_review");
  assert.equal(activity[0].syncUnconfirmed, true);
  assert.equal(activity[0].reactions, 0);
  assert.equal(activity[0].mediaUrl, undefined);
  assert.equal(activity[0].credential, undefined);
});
