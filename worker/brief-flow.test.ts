import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryStore } from "./store.ts";
import { runOnce } from "./run.ts";
import { mockProviders } from "./providers/index.ts";
import { buildPrompt } from "./providers/prompt.ts";
import { parseApprovedContext, usableContext, loadApprovedContext } from "./context.ts";
import { newDraftRecord, type CampaignBriefRecord } from "../src/lib/campaign.ts";
import { validateBrief } from "../src/lib/brief.ts";
import type { Providers } from "./providers/types.ts";

const NOW = new Date("2026-12-08T14:00:00Z");

function record(status: CampaignBriefRecord["status"], id = "b1", assistant = ""): CampaignBriefRecord {
  const v = validateBrief({
    schemaVersion: 1, audience: "b2b", objective: "restocking",
    products: ["hardwound_paper_towels", "jumbo_toilet_tissue"], offer: "Request a restocking quote",
    tone: "professional", cta: { type: "request_quote", destinationUrl: "https://edtlenterprise.com/quote" },
    geo: { region: "Atlanta metro", venueTypes: ["gym", "church"] }, campaignDate: "2026-12-20",
  }, NOW);
  assert.ok(v.ok);
  const r = newDraftRecord({ id, brief: v.ok ? v.brief : (null as never), warnings: [], assistant, payloadHash: "h", now: NOW.getTime() });
  r.status = status;
  if (status === "accepted") r.approvals.campaign = "approved";
  return r;
}

const approved = parseApprovedContext(JSON.stringify({
  approved: true, approvedBy: "owner", approvedAt: "2026-12-08", brand: "Sevenfold by EDTL",
  website: "https://edtlenterprise.com", facts: ["Test fact from the approved website."],
  forbiddenClaims: ["No invented prices."],
}));

function spyProviders() {
  const calls = { scripts: 0, video: 0, publish: 0 };
  const p: Providers = {
    scripts: { async generate(post, gen) { calls.scripts++; return mockProviders.scripts.generate(post, gen); } },
    video: { async render(post, s) { calls.video++; return mockProviders.video.render(post, s); } },
    poster: { async publish(pl, post) { calls.publish++; return mockProviders.poster.publish(pl, post); } },
  };
  return { p, calls };
}

test("the committed approved-context file is valid but NOT approved yet", () => {
  const ctx = loadApprovedContext();
  assert.ok(ctx);
  assert.equal(ctx.approved, false);
  assert.equal(usableContext(ctx), null);
});

test("context must be approved and contain facts to be usable", () => {
  assert.ok(usableContext(approved));
  assert.equal(usableContext(approved && { ...approved, facts: [] }), null);
  assert.equal(usableContext(approved && { ...approved, approved: false }), null);
  assert.equal(parseApprovedContext("not json"), null);
});

test("draft, changes-requested and rejected briefs never reach the creative workflow", async () => {
  for (const s of ["draft", "changes_requested", "rejected"] as const) {
    const store = new MemoryStore();
    store.briefs.push(record(s));
    const { p, calls } = spyProviders();
    await runOnce(store, "r", p, approved);
    assert.equal(store.posts.length, 0, s);
    assert.equal(calls.scripts + calls.video + calls.publish, 0, s);
  }
});

test("an accepted brief without approved context waits and logs why", async () => {
  const store = new MemoryStore();
  store.briefs.push(record("accepted"));
  await runOnce(store, "r", mockProviders, null);
  assert.equal(store.posts.length, 0);
  assert.equal(store.briefs[0].postId, undefined);
  assert.ok(store.logs.some((l) => l.status === "skipped" && l.message.includes("approved EDTL context")));
});

test("an accepted brief with approved context becomes a queued video post", async () => {
  const store = new MemoryStore();
  store.briefs.push(record("accepted"));
  const { p, calls } = spyProviders();
  const res = await runOnce(store, "r", p, approved);

  assert.equal(res.processed, 0);
  const post = store.posts[0];
  assert.equal(post.briefId, "b1");
  assert.equal(post.status, "planned");
  assert.equal(post.generateVideo, true);
  assert.equal(post.script, "");
  assert.equal(store.briefs[0].postId, post.id);
  assert.ok(store.briefs[0].audit.some((a) => a.action === "converted_to_post"));
  assert.equal(store.briefs[0].approvals.paidLaunch, "disabled");
  assert.equal(calls.scripts + calls.video + calls.publish, 0);
});

test("kill switch blocks brief conversion", async () => {
  const store = new MemoryStore();
  store.settings.killSwitch = true;
  store.briefs.push(record("accepted"));
  await runOnce(store, "r", mockProviders, approved);
  assert.equal(store.posts.length, 0);
  assert.equal(store.briefs[0].postId, undefined);
});

test("dry-run is reflected in logs", async () => {
  const store = new MemoryStore();
  store.briefs.push(record("accepted"));
  await runOnce(store, "r", mockProviders, approved);
  assert.ok(store.logs.every((l) => l.message.startsWith("[dry-run]") || l.step === "cleanup"));
});

test("brief conversion does not call the legacy video provider", async () => {
  const store = new MemoryStore();
  store.briefs.push(record("accepted"));
  const { p, calls } = spyProviders();
  const failing: Providers = { ...p, video: { async render() { throw new Error("HeyGen video provider is not configured"); } } };
  await runOnce(store, "r1", failing, approved);
  assert.equal(store.posts[0].status, "planned");
  assert.equal(store.posts[0].script, "");
  await runOnce(store, "r2", failing, approved);
  assert.equal(calls.scripts, 0);
});

test("a brief that is edited back out of 'accepted' is not used by an existing post", async () => {
  const store = new MemoryStore();
  store.briefs.push(record("accepted"));
  store.posts.push({ id: "brief-b1", horizon: 30, day: 1, theme: "t", hook: "h", script: "", caption: "", platforms: ["facebook"], status: "planned", briefId: "b1" });
  store.briefs[0].status = "changes_requested";
  const { p, calls } = spyProviders();
  await runOnce(store, "r", p, approved);
  assert.equal(calls.scripts, 0);
  assert.equal(store.posts[0].status, "planned");
});

test("the prompt uses the brief and only approved facts", () => {
  const b = record("accepted");
  assert.ok(approved);
  const prompt = buildPrompt({ brief: b.brief, context: approved });
  for (const s of ["Sevenfold by EDTL", "Hardwound paper towels", "Jumbo toilet tissue", "request quote", "Atlanta metro", "gym, church", "Test fact from the approved website.", "No invented prices."]) {
    assert.ok(prompt.includes(s), s);
  }
});

test("assistant briefs never enter legacy generation even when accepted before attachment", async () => {
  const store = new MemoryStore();
  store.briefs.push(record("accepted", "mcp", "chatgpt"));
  const { p, calls } = spyProviders();
  await runOnce(store, "mcp", p, approved);
  assert.equal(store.posts.length, 0);
  assert.equal(calls.scripts + calls.video + calls.publish, 0);
});
