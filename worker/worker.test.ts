import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryStore } from "./store.ts";
import { runVideoWorkflow } from "./video-workflow.ts";
import type { VideoProviders } from "./providers.ts";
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
  let published = 0;
  const providers: VideoProviders = {
    async writeCopy() { return { hook: "Meet Sevenfold", script: "Learn about Sevenfold.", caption: "Visit EDTL." }; },
    async startRender(post) { return `render-${post.id}`; },
    async getRender() { return { status: "completed", url: "https://example.com/video.mp4" }; },
    facebook: {
      async start() { return { id: "123", uploadUrl: "https://rupload.facebook.com/upload" }; },
      async publish() { published++; },
    },
  };
  return { providers, publishCount: () => published };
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

test("the worker renders before review and publishes at most once per UTC day", async () => {
  const store = new MemoryStore();
  store.settings.dryRun = false;
  const fake = fakeProviders();
  const run = (id: string, now = TODAY) => runVideoWorkflow(store, () => fake.providers, id, now);
  store.posts.push(videoPost("first"), videoPost("second"));
  await run("script");
  assert.equal(store.posts[0].status, "rendering");
  assert.equal(store.posts[1].status, "planned");
  await run("poll");
  assert.equal(store.posts[0].status, "awaiting_approval");
  assert.equal(fake.publishCount(), 0);
  await store.updatePost({ ...store.posts[0], status: "approved", publishAt: TODAY + 1 });
  await run("before scheduled time");
  assert.equal(fake.publishCount(), 0);
  await run("due", TODAY + 1);
  assert.equal(store.posts[0].status, "posted");
  assert.equal(store.posts[0].facebookVideoId, "123");
  await store.updatePost({ ...store.posts[1], status: "approved", publishAt: TODAY, heygenVideoId: "render-second" });
  await run("same day retry", TODAY + 2);
  assert.equal(store.posts[1].status, "approved");
  assert.equal(fake.publishCount(), 1);
  await run("next day", TODAY + DAY);
  assert.equal(store.posts[1].status, "posted");
  assert.equal(fake.publishCount(), 2);
});

test("a failed or uncertain Facebook submission retains its upload ID and is not retried", async () => {
  const store = new MemoryStore();
  store.settings.dryRun = false;
  const { providers } = fakeProviders();
  let attempts = 0;
  providers.facebook!.publish = async () => { attempts++; throw new Error("Timed out"); };
  store.posts.push({ ...videoPost("post"), status: "approved", heygenVideoId: "render", publishAt: TODAY });
  await runVideoWorkflow(store, () => providers, "first", TODAY);
  assert.equal(store.posts[0].status, "publish_review");
  assert.equal(store.posts[0].facebookVideoId, "123");
  await runVideoWorkflow(store, () => providers, "retry", TODAY + DAY);
  assert.equal(attempts, 1);
});
