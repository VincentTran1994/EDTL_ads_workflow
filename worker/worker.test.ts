import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryStore } from "./store.ts";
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
