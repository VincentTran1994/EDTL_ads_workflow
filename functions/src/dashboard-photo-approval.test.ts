import assert from "node:assert/strict";
import test from "node:test";
import { approveDashboardPhoto, type PhotoReviewResult } from "./dashboard-photo-approval.ts";
const page = "1502064836325065";
const raw = JSON.stringify({ id: "ca9ebcf3-9c34-4dcf-acc2-1b0700e894d7", digest: "a".repeat(64) });
function fixture() {
  const results: PhotoReviewResult[] = [];
  let claim = false, posts = 0;
  return { results, posts: () => posts, rt: {
    pageId: page, ownerUid: "owner", enabled: true, now: () => 25,
    async claim() {
      if (claim) return { state: "already_claimed" as const };
      claim = true; return { state: "claimed" as const };
    },
    async publish() { posts++; return page + "_123456"; },
    async verify() { return true; },
    async finish(_id: string, result: PhotoReviewResult) { results.push(result); },
  } };
}
test("anonymous, disabled, wrong Page, and extra inputs cannot publish", async () => {
  const { rt, posts } = fixture();
  assert.equal((await approveDashboardPhoto(raw, { ...rt, ownerUid: undefined })).status, 403);
  assert.equal((await approveDashboardPhoto(raw, { ...rt, enabled: false })).status, 503);
  assert.equal((await approveDashboardPhoto(raw, { ...rt, pageId: "1234567890" })).status, 503);
  assert.equal((await approveDashboardPhoto(raw.replace(/}$/, ',"published":true}'), rt)).status, 400);
  assert.equal(posts(), 0);
});
test("only one public write happens and Meta must confirm the post", async () => {
  const { rt, posts, results } = fixture();
  const result = await Promise.all([approveDashboardPhoto(raw, rt), approveDashboardPhoto(raw, rt)]);
  assert.deepEqual(result.map(r => r.status).sort(), [200, 409]);
  assert.equal(posts(), 1);
  assert.deepEqual(results, [{ status: "published", postId: page + "_123456", verifiedAt: 25 }]);
});
test("unknown write outcome stays claimed and is not retried", async () => {
  const { rt, posts, results } = fixture();
  assert.equal((await approveDashboardPhoto(raw, { ...rt, verify: async () => false })).status, 202);
  assert.equal((await approveDashboardPhoto(raw, rt)).status, 409);
  assert.equal(posts(), 1);
  assert.deepEqual(results, [{ status: "publish_uncertain", postId: page + "_123456" }]);
});
