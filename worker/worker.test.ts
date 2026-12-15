import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryStore } from "./store.ts";
import { runVideoWorkflow } from "./video-workflow.ts";
import { createProviders, type VideoProviders } from "./providers.ts";
import type { PlannedPost } from "../src/lib/types.ts";
import { runOnce } from "./run.ts";
import { cleanup } from "./cleanup.ts";
import { makeLog, RETENTION_DAYS } from "../src/lib/retention.ts";

const DAY = 24 * 60 * 60 * 1000;

test("failed logs live longer than ok logs", () => {
  const ok = makeLog({ runId: "r", step: "plan", status: "ok", message: "x" }, 0);
  const bad = makeLog({ runId: "r", step: "post", status: "failed", message: "x" }, 0);
  assert.equal(ok.expiresAt, RETENTION_DAYS.ok * DAY);
  assert.equal(bad.expiresAt, RETENTION_DAYS.failed * DAY);
});

test("long messages are truncated", () => {
  const log = makeLog({ runId: "r", step: "plan", status: "ok", message: "a".repeat(5000) });
  assert.ok(log.message.length <= 1001);
});

test("kill switch stops the run", async () => {
  const store = new MemoryStore();
  store.settings.killSwitch = true;
  store.posts.push({
    id: "p1", horizon: 30, day: 1, theme: "t", hook: "h", script: "s",
    caption: "c", platforms: ["facebook"], status: "planned",
  });
  const res = await runOnce(store, "r1");
  assert.equal(res.processed, 0);
  assert.equal(store.posts[0].status, "planned");
});

test("due posts move to approval, never to posted", async () => {
  const store = new MemoryStore();
  store.posts.push({
    id: "p1", horizon: 30, day: 1, theme: "t", hook: "h", script: "s",
    caption: "c", platforms: ["facebook"], status: "planned",
  });
  await runOnce(store, "r1");
  assert.equal(store.posts[0].status, "awaiting_approval");
});

test("cleanup removes only expired logs", async () => {
  const store = new MemoryStore();
  await store.addLog(makeLog({ runId: "old", step: "plan", status: "ok", message: "old" }, 0));
  const now = 40 * DAY;
  await store.addLog(makeLog({ runId: "new", step: "plan", status: "ok", message: "new" }, now));
  const removed = await cleanup(store, "c1", now);
  assert.equal(removed, 1);
  assert.ok((await store.listLogs()).every((l) => l.runId !== "old"));
});

const TODAY = Date.UTC(2026, 11, 8, 14);
const videoPost = (id: string): PlannedPost => ({
  id, horizon: 30, day: 1, theme: "Meet Sevenfold", hook: "", script: "", caption: "",
  platforms: ["facebook"], status: "planned", generateVideo: true,
});

function fakeProviders() {
  let drafts = 0;
  const providers: VideoProviders = {
    async writeCopy() { return { hook: "Meet Sevenfold", script: "Learn about Sevenfold.", caption: "Visit EDTL." }; },
    async startRender(post) { return `render-${post.id}`; },
    async getRender() { return { status: "completed", url: "https://example.com/video.mp4" }; },
    facebook: {
      async start() { return { id: "123", uploadUrl: "https://rupload.facebook.com/upload" }; },
      async draft() { drafts++; },
    },
  };
  return { providers, draftCount: () => drafts };
}

test("dry-run and kill switch never load production providers", async () => {
  const store = new MemoryStore();
  store.posts.push(videoPost("post"));
  const load = () => { throw new Error("Provider loading should be skipped"); };
  await runVideoWorkflow(store, load, "dry-run", TODAY);
  store.settings.dryRun = false;
  store.settings.killSwitch = true;
  await runVideoWorkflow(store, load, "paused", TODAY);
  assert.equal(store.posts[0].status, "planned");
});

test("generated video goes to Facebook as a draft, once per UTC day", async () => {
  const store = new MemoryStore();
  store.settings.dryRun = false;
  const fake = fakeProviders();
  const run = (id: string, now = TODAY) => runVideoWorkflow(store, () => fake.providers, id, now);
  store.posts.push(videoPost("first"), videoPost("second"));
  await run("script");
  assert.equal(store.posts[0].status, "rendering");
  await run("poll");
  assert.equal(store.posts[0].status, "awaiting_approval");
  await run("draft");
  assert.equal(store.posts[0].status, "facebook_draft");
  assert.equal(store.posts[0].facebookVideoId, "123");
  assert.equal(fake.draftCount(), 1);
  await store.updatePost({ ...store.posts[1], status: "awaiting_approval", videoUrl: "https://example.com/manual.mp4", caption: "Manual" });
  await run("same day");
  assert.equal(store.posts[1].status, "awaiting_approval");
  assert.equal(fake.draftCount(), 1);
  await run("next day", TODAY + DAY);
  assert.equal(store.posts[1].status, "facebook_draft");
  assert.equal(fake.draftCount(), 2);
});

test("an uncertain Facebook draft retains its upload ID and is not retried", async () => {
  const store = new MemoryStore();
  store.settings.dryRun = false;
  const { providers } = fakeProviders();
  let attempts = 0;
  providers.facebook!.draft = async () => { attempts++; throw new Error("Timed out"); };
  store.posts.push({ ...videoPost("post"), status: "awaiting_approval", videoUrl: "https://example.com/video.mp4", caption: "Visit EDTL." });
  await runVideoWorkflow(store, () => providers, "first", TODAY);
  assert.equal(store.posts[0].status, "draft_review");
  assert.equal(store.posts[0].facebookVideoId, "123");
  await runVideoWorkflow(store, () => providers, "retry", TODAY + DAY);
  assert.equal(attempts, 1);
});

test("Meta request finishes a Reel as DRAFT with title, caption, and AI disclosure", async () => {
  const original = globalThis.fetch;
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify(calls.length === 1 ?
      { video_id: "123", upload_url: "https://rupload.facebook.com/upload" } : { success: true }),
    { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const provider = createProviders({ ...process.env, FACEBOOK_DRAFT_ENABLED: "true", FACEBOOK_GRAPH_VERSION: "v27.0",
      FACEBOOK_PAGE_ID: "456", FACEBOOK_PAGE_ACCESS_TOKEN: "test-token" }, null).facebook!;
    const upload = await provider.start();
    await provider.draft(upload.id, upload.uploadUrl, "https://example.com/video.mp4", "Sevenfold tissue", "Visit EDTL", true);
    assert.equal(calls.length, 3);
    const finish = calls[2].init.body as URLSearchParams;
    assert.equal(finish.get("video_state"), "DRAFT");
    assert.equal(finish.get("title"), "Sevenfold tissue");
    assert.equal(finish.get("description"), "Visit EDTL");
    assert.equal(finish.get("is_ai_generated"), "true");
    assert.equal(calls[1].init.headers && (calls[1].init.headers as Record<string, string>).file_url,
      "https://example.com/video.mp4");
  } finally {
    globalThis.fetch = original;
  }
});

test("a dashboard Reel waits for the owner's explicit handoff", async () => {
  const store = new MemoryStore();
  store.settings.dryRun = false;
  const fake = fakeProviders();
  store.posts.push({ ...videoPost("manual"), manualMetaHandoff: true });
  for (const phase of ["script", "poll", "wait"]) {
    await runVideoWorkflow(store, () => fake.providers, phase, TODAY);
  }
  assert.equal(store.posts[0].status, "awaiting_approval");
  assert.equal(fake.draftCount(), 0);
});
