import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { handleIntake, sha256Hex, MAX_BODY_BYTES, MAX_PER_HOUR, type IntakeRequest } from "./handler.ts";
import { FirestoreIntakeStore } from "./firestore-store.ts";
import { MemoryIntakeStore } from "./store.ts";
import type { CampaignBriefRecord } from "../../src/lib/campaign.ts";

const NOW = Date.parse("2026-12-08T14:00:00Z");
const TOKEN = "chatgpt-test-token-0123456789abcdef";
const TOKENS = { chatgpt: sha256Hex(TOKEN), gemini: sha256Hex("gemini-test-token-0123456789abcdef") };

const brief = (over: Record<string, unknown> = {}) => ({
  schemaVersion: 1, audience: "retail", objective: "sales", products: ["jumbo_toilet_tissue"],
  tone: "friendly", cta: { type: "buy_online", destinationUrl: "https://edtlenterprise.com" },
  geo: { zip: "30548" }, campaignDate: "2026-12-20", ...over,
});
const KEY = "key-0000000000000001";

function req(body: unknown, over: Partial<IntakeRequest> = {}, token: string | null = TOKEN): IntakeRequest {
  return {
    method: "POST",
    path: "/v1/campaign-briefs",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
    ...over,
  };
}
const env = (b = brief(), key = KEY, extra: Record<string, unknown> = {}) => ({ idempotencyKey: key, brief: b, ...extra });

let n = 0;
const deps = (store = new MemoryIntakeStore()) => ({ store, tokens: TOKENS, now: () => NOW, newId: () => `brief-${++n}` });

// ---------- authentication ----------

test("missing, malformed and wrong tokens are rejected before anything is parsed", async () => {
  const d = deps();
  assert.equal((await handleIntake(req(env(), {}, null), d)).status, 401);
  assert.equal((await handleIntake(req(env(), {}, "wrong-token-0123456789abcdef"), d)).status, 401);
  const basic = req(env());
  basic.headers.authorization = `Basic ${TOKEN}`;
  assert.equal((await handleIntake(basic, d)).status, 401);
  const short = req(env(), {}, "short");
  assert.equal((await handleIntake(short, d)).status, 401);
  // an unauthenticated request with garbage body still gets 401, not a parse error
  assert.equal((await handleIntake(req("{not json", {}, null), d)).status, 401);
  assert.equal(d.store.records.size, 0);
});

test("valid token creates a draft and the source comes from the token, not the body", async () => {
  const d = deps();
  const r = await handleIntake(req(env()), d);
  assert.equal(r.status, 201);
  const rec = [...d.store.records.values()][0];
  assert.equal(rec.source.assistant, "chatgpt");
  const spoof = await handleIntake(req(env(brief(), "key-0000000000000002", { assistant: "owner" })), d);
  assert.equal(spoof.status, 400); // unknown top-level field
});

test("Custom GPT token header authenticates without Authorization", async () => {
  const d = deps();
  const request = req(env(), { headers: { "content-type": "application/json", "x-edtl-intake-token": TOKEN } }, null);
  const result = await handleIntake(request, d);
  assert.equal(result.status, 201);
  assert.equal([...d.store.records.values()][0].source.assistant, "chatgpt");
  request.headers["x-edtl-intake-token"] = "wrong-token-0123456789abcdef";
  assert.equal((await handleIntake(request, d)).status, 401);
});

test("responses and records never contain the token or its hash", async () => {
  const d = deps();
  const r = await handleIntake(req(env()), d);
  const blob = JSON.stringify(r) + JSON.stringify([...d.store.records.values()]) + JSON.stringify(await handleIntake(req(env(), {}, "nope-nope-nope-nope-nope"), d));
  assert.ok(!blob.includes(TOKEN));
  assert.ok(!blob.includes(TOKENS.chatgpt));
});

test("fails closed when no tokens are configured", async () => {
  const d = { ...deps(), tokens: {} };
  assert.equal((await handleIntake(req(env()), d)).status, 503);
});

test("wrong method, path, content type and oversized bodies", async () => {
  const d = deps();
  assert.equal((await handleIntake(req(env(), { method: "GET" }), d)).status, 405);
  assert.equal((await handleIntake(req(env(), { path: "/other" }), d)).status, 404);
  const ct = req(env());
  ct.headers["content-type"] = "text/plain";
  assert.equal((await handleIntake(ct, d)).status, 415);
  const big = await handleIntake(req(env(brief({ notes: "x".repeat(MAX_BODY_BYTES) }))), d);
  assert.equal(big.status, 413);
  assert.equal((await handleIntake(req("{not json"), d)).status, 400);
  assert.equal((await handleIntake(req("[]"), d)).status, 400);
});

// ---------- validation through the API ----------

test("invalid briefs return 422 with field errors and are not saved", async () => {
  const d = deps();
  const r = await handleIntake(req(env(brief({ products: [] }))), d);
  assert.equal(r.status, 422);
  assert.ok(JSON.stringify(r.body).includes("products"));
  assert.equal(d.store.records.size, 0);
});

test("idempotencyKey format is enforced", async () => {
  const d = deps();
  assert.equal((await handleIntake(req(env(brief(), "short")), d)).status, 400);
  assert.equal((await handleIntake(req({ brief: brief() }), d)).status, 400);
  assert.equal((await handleIntake(req(env(brief(), "has spaces in it!!!!")), d)).status, 400);
});

// ---------- replay and duplicates ----------

test("stale or malformed requestedAt is rejected, fresh is accepted", async () => {
  const d = deps();
  const old = new Date(NOW - 16 * 60 * 1000).toISOString();
  const fresh = new Date(NOW - 5 * 60 * 1000).toISOString();
  assert.equal((await handleIntake(req(env(brief(), KEY, { requestedAt: old })), d)).status, 400);
  assert.equal((await handleIntake(req(env(brief(), KEY, { requestedAt: "yesterday" })), d)).status, 400);
  assert.equal((await handleIntake(req(env(brief(), KEY, { requestedAt: fresh })), d)).status, 201);
});

test("replaying the same key and payload returns the original draft, once", async () => {
  const d = deps();
  const first = await handleIntake(req(env()), d);
  const again = await handleIntake(req(env()), d);
  assert.equal(first.status, 201);
  assert.equal(again.status, 200);
  assert.equal((again.body as { replayed: boolean }).replayed, true);
  assert.equal((again.body as { id: string }).id, (first.body as { id: string }).id);
  assert.equal(d.store.records.size, 1);
});

test("reusing a key with a different brief is a 409 conflict", async () => {
  const d = deps();
  await handleIntake(req(env()), d);
  const r = await handleIntake(req(env(brief({ objective: "awareness" }))), d);
  assert.equal(r.status, 409);
  assert.equal(d.store.records.size, 1);
});

test("the same brief under a new key within 24h is a duplicate", async () => {
  const d = deps();
  await handleIntake(req(env()), d);
  const r = await handleIntake(req(env(brief(), "key-0000000000000009")), d);
  assert.equal(r.status, 409);
  assert.equal((r.body as { error: { code: string } }).error.code, "duplicate_brief");
  assert.equal(d.store.records.size, 1);
});

test("key order and whitespace do not defeat duplicate detection", async () => {
  const d = deps();
  await handleIntake(req(env()), d);
  const reordered = { campaignDate: "2026-12-20", geo: { zip: "30548" }, cta: { destinationUrl: "https://edtlenterprise.com", type: "buy_online" }, tone: "friendly", products: ["jumbo_toilet_tissue"], objective: "sales", audience: "retail", schemaVersion: 1 };
  const r = await handleIntake(req(env(reordered as ReturnType<typeof brief>, "key-0000000000000010")), d);
  assert.equal(r.status, 409);
});

test("keys are scoped per assistant", async () => {
  const d = deps();
  await handleIntake(req(env(brief({ objective: "traffic" }))), d);
  const other = await handleIntake(req(env(brief({ objective: "awareness" })), {}, "gemini-test-token-0123456789abcdef"), d);
  assert.equal(other.status, 201); // same key string, different assistant, different brief
});

test("rate limit applies per assistant per hour", async () => {
  const d = deps();
  for (let i = 0; i < MAX_PER_HOUR; i++) {
    const r = await handleIntake(req(env(brief({ offer: `offer ${i}` }), `key-${String(i).padStart(16, "0")}`)), d);
    assert.equal(r.status, 201);
  }
  const over = await handleIntake(req(env(brief({ offer: "one too many" }), "key-9999999999999999")), d);
  assert.equal(over.status, 429);
});

// ---------- command intake can never launch ads ----------

test("intake only creates drafts with paid launch disabled", async () => {
  const d = deps();
  const r = await handleIntake(req(env(brief({ budget: { dailyUsd: 500, totalUsd: 5000 } }))), d);
  assert.equal(r.status, 201);
  assert.equal((r.body as { status: string }).status, "draft");
  const rec = [...d.store.records.values()][0];
  assert.equal(rec.status, "draft");
  assert.equal(rec.approvals.campaign, "pending");
  assert.equal(rec.approvals.paidLaunch, "disabled");
  assert.equal(rec.postId, undefined);
});

test("launch/publish/spend style fields are rejected, not ignored", async () => {
  const d = deps();
  for (const extra of [{ launch: true }, { publish: true }, { autoApprove: true }, { status: "accepted" }]) {
    assert.equal((await handleIntake(req(env(brief(), KEY, extra)), d)).status, 400);
    assert.equal((await handleIntake(req(env(brief(extra))), d)).status, 422);
  }
  assert.equal(d.store.records.size, 0);
});

test("intake code does not import posting, providers, the worker or the Meta/TikTok/HeyGen APIs", () => {
  const dir = new URL(".", import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  assert.ok(files.length >= 4);
  for (const f of files) {
    const src = readFileSync(new URL(f, dir), "utf8");
    const imports = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
    for (const i of imports) {
      assert.ok(!/worker|providers|poster|run\.ts/.test(i), `${f} imports ${i}`);
    }
    assert.ok(!/graph\.facebook|business-api\.tiktok|heygen|googleads|ads\.google/i.test(src), `${f} mentions an ad/video API`);
  }
});

// ---------- Firestore persistence (fake Firestore: no network, no emulator) ----------

type Doc = Record<string, unknown>;
class FakeFirestore {
  cols = new Map<string, Map<string, Doc>>();
  txCount = 0;
  col(name: string) {
    if (!this.cols.has(name)) this.cols.set(name, new Map());
    return this.cols.get(name)!;
  }
  collection(name: string) {
    return {
      doc: (id: string) => ({ kind: "doc" as const, col: name, id }),
      where: (field: string, _op: string, value: unknown) => ({
        limit: (max: number) => ({ kind: "query" as const, col: name, field, value, max }),
      }),
    };
  }
  async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
    this.txCount++;
    const writes: { col: string; id: string; data: Doc }[] = [];
    const tx = {
      get: async (ref: { kind: string; col: string; id?: string; field?: string; value?: unknown; max?: number }) => {
        if (ref.kind === "doc") {
          const d = this.col(ref.col).get(ref.id!);
          return { exists: d !== undefined, data: () => d };
        }
        const docs = [...this.col(ref.col).values()].filter((d) => d[ref.field!] === ref.value).slice(0, ref.max);
        return { docs: docs.map((d) => ({ data: () => d })) };
      },
      set: (ref: { col: string; id: string }, data: Doc) => writes.push({ col: ref.col, id: ref.id, data }),
    };
    const out = await fn(tx);
    for (const w of writes) this.col(w.col).set(w.id, structuredClone(w.data));
    return out;
  }
}

test("Firestore store persists the draft, the idempotency key and the rate counter", async () => {
  const fake = new FakeFirestore();
  const d = { store: new FirestoreIntakeStore(fake as never), tokens: TOKENS, now: () => NOW, newId: () => "fs-brief-1" };

  const r = await handleIntake(req(env()), d);
  assert.equal(r.status, 201);

  const saved = fake.col("campaignBriefs").get("fs-brief-1") as unknown as CampaignBriefRecord;
  assert.equal(saved.status, "draft");
  assert.equal(saved.source.assistant, "chatgpt");
  assert.equal(saved.approvals.paidLaunch, "disabled");
  assert.equal(saved.audit[0].action, "created");
  assert.equal(saved.audit[0].actor, "chatgpt");
  assert.ok(saved.createdAt === NOW && saved.updatedAt === NOW);
  assert.equal(fake.col("intakeKeys").size, 1);
  assert.equal([...fake.col("intakeRate").values()][0].count, 1);
  assert.equal(fake.col("posts").size, 0); // intake never touches posts
});

test("Firestore store: replay, conflict and duplicate behave like the memory store", async () => {
  const fake = new FakeFirestore();
  let i = 0;
  const d = { store: new FirestoreIntakeStore(fake as never), tokens: TOKENS, now: () => NOW, newId: () => `fs-${++i}` };

  assert.equal((await handleIntake(req(env()), d)).status, 201);
  const replay = await handleIntake(req(env()), d);
  assert.equal(replay.status, 200);
  assert.equal((replay.body as { id: string }).id, "fs-1");
  assert.equal((await handleIntake(req(env(brief({ objective: "awareness" }))), d)).status, 409);
  assert.equal((await handleIntake(req(env(brief(), "key-0000000000000077")), d)).status, 409);
  assert.equal(fake.col("campaignBriefs").size, 1);
  assert.equal([...fake.col("intakeRate").values()][0].count, 1); // replays/duplicates are not counted
});

test("Firestore store enforces the hourly limit inside the transaction", async () => {
  const fake = new FakeFirestore();
  let i = 0;
  const d = { store: new FirestoreIntakeStore(fake as never), tokens: TOKENS, now: () => NOW, newId: () => `fs-${++i}` };
  for (let k = 0; k < MAX_PER_HOUR; k++) {
    assert.equal((await handleIntake(req(env(brief({ offer: `o${k}` }), `key-${String(k).padStart(16, "0")}`)), d)).status, 201);
  }
  assert.equal((await handleIntake(req(env(brief({ offer: "extra" }), "key-8888888888888888")), d)).status, 429);
  assert.equal(fake.col("campaignBriefs").size, MAX_PER_HOUR);
});
