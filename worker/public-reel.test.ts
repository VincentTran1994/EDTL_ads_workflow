import { test } from "node:test";
import assert from "node:assert/strict";
import { createProviders } from "./providers.ts";

const env = {NODE_ENV: "test" as const, FACEBOOK_DRAFT_ENABLED: "true", FACEBOOK_PAGE_ID: "1502064836325065",
  FACEBOOK_GRAPH_VERSION: "v27.0", FACEBOOK_PAGE_ACCESS_TOKEN: "fixture-not-a-real-token"};
const id = "123456789";
const upload = "https://rupload.facebook.com/fixture";
const asset = "https://storage.googleapis.com/example/reel.mp4";
const args = [id, upload, asset, "Check the Fit", "Measure the dispenser.", true] as const;

test("draft never publishes and public Reel requires its own flag", async t => {
  const seen: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.redirect, "error");
    if (url === upload) return Response.json({ success: true });
    assert.ok(url.endsWith("/1502064836325065/video_reels"));
    const body = init.body as URLSearchParams;
    assert.equal(body.get("upload_phase"), "finish");
    assert.equal(body.get("video_id"), id);
    assert.equal(body.get("is_ai_generated"), "true");
    seen.push(body.get("video_state")!);
    return Response.json({success: true, post_id: "1502064836325065_123456789"});
  });
  const normal = createProviders(env, null).facebook!;
  assert.equal(normal.publish, undefined);
  await normal.draft(...args);
  const enabled = createProviders({...env, FACEBOOK_PUBLIC_REEL_ENABLED:"true"}, null).facebook!;
  assert.deepEqual(await enabled.publish!(...args), {videoId: id, postId:"1502064836325065_123456789"});
  assert.deepEqual(seen, ["DRAFT", "PUBLISHED"]);
});

test("uncertain finish is not retried and keeps caller's session ID", async t => {
  let sends = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    sends++;
    if (url === upload) return Response.json({ success: true });
    throw new Error("fixture transport timeout");
  });
  const enabled = createProviders({...env, FACEBOOK_PUBLIC_REEL_ENABLED:"true"}, null).facebook!;
  await assert.rejects(enabled.publish!(...args), /Facebook Reel publish request failed/);
  assert.equal(sends, 2);
  await assert.rejects(enabled.publish!(id, "https://example.com/upload", asset, args[3], args[4], args[5]),
    /Invalid Facebook Reel upload session/);
  assert.equal(sends, 2);
});
