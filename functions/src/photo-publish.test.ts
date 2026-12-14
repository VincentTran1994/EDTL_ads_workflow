import { createHash, createHmac } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { approvalMessage, handlePhotoPublish, postFacebookPhoto, type PhotoDraft, type PhotoStore } from "./photo-publish.ts";

const id = "ada1303d-efcc-4163-a10b-7fc9ca718fff";
const stageToken = "s".repeat(43);
const approvalKey = "b1".repeat(32); // synthetic only
const pageId = "123456789";
const now = 1_797_270_000_000;
const sample = Buffer.from("89504e470d0a1a0a0000010203040506", "hex").toString("base64");
const draftData = { id, caption: "Example promotion for QA", imageType: "image/png", imageBase64: sample };
const digestOf = (v: string) => createHash("sha256").update(v).digest("hex");

function fixture(enabled = true, fails = false) {
  let draft: PhotoDraft | null = null;
  const posted: PhotoDraft[] = [];
  const store: PhotoStore = {
    async stage(d) { if (!draft) draft = d; return draft; },
    async get() { return draft; },
    async claim(_id, digest) {
      if (!draft || draft.digest !== digest || draft.status !== "draft") return null;
      const previous = draft;
      draft = { ...draft, status: "publishing" };
      return previous;
    },
    async finish(_id, _digest, result) { draft = { ...draft!, ...result }; },
  };
  const call = (path: string, value: object, auth: { token?: string; approval?: string } = {}) =>
    handlePhotoPublish({ method: "POST", path, raw: JSON.stringify(value), ...auth }, {
      pageId, approvalKey, stageHash: digestOf(stageToken), now: () => now, enabled, store,
      async publish(d) {
        posted.push(d);
        if (fails) throw new Error("simulated provider timeout");
        return pageId + "_4321";
      },
    });
  function approve(expires = now + 60_000) {
    const mac = createHmac("sha256", Buffer.from(approvalKey, "hex")).update(approvalMessage(draft!, expires)).digest("hex");
    return `${expires}.${mac}`;
  }
  return { posted, approve, call, stage: () => call("/draft", draftData, { token: stageToken }),
    current: () => draft!, run: (approval: string) => call("/publish", { id, digest: draft!.digest }, { approval }) };
}

test("draft credentials stage immutable image/caption and cannot approve a post", async () => {
  const f = fixture();
  assert.equal((await f.call("/draft", draftData)).status, 401);
  const result = await f.stage();
  assert.equal(result.status, 200);
  assert.equal(Object.hasOwn(result.body, "imageBase64"), false);
  assert.equal((await f.call("/draft", { ...draftData, caption: "changed" }, { token: stageToken })).status, 409);
  assert.equal((await f.call("/publish", { id, digest: f.current().digest, approved: true }, { token: stageToken })).status, 400);
  assert.equal((await f.call("/publish", { id, digest: f.current().digest }, { token: stageToken })).status, 403);
  assert.equal(f.posted.length, 0);
});

test("invalid image and caller-selected destination are refused", async () => {
  const f = fixture();
  assert.equal((await f.call("/draft", { ...draftData, pageId: "77777" }, { token: stageToken })).status, 400);
  assert.equal((await f.call("/draft", { ...draftData, imageType: "image/gif" }, { token: stageToken })).status, 400);
  assert.equal((await f.call("/draft", { ...draftData, imageBase64: Buffer.alloc(100).toString("base64") }, { token: stageToken })).status, 400);
});

test("live flag, expired proof and altered digest never call the provider", async () => {
  const off = fixture(false);
  await off.stage();
  assert.equal((await off.run(off.approve())).status, 503);
  const f = fixture();
  await f.stage();
  assert.equal((await f.run(f.approve(now - 1))).status, 403);
  assert.equal((await f.call("/publish", { id, digest: "a".repeat(64) }, { approval: f.approve() })).status, 409);
  assert.equal(f.posted.length + off.posted.length, 0);
});

test("exact content is published once on concurrent/replayed approvals", async () => {
  const f = fixture();
  await f.stage();
  const approval = f.approve();
  await Promise.all([f.run(approval), f.run(approval)]);
  assert.equal(f.posted.length, 1);
  assert.equal(f.posted[0]?.caption, draftData.caption);
  assert.equal(f.current().status, "published");
  assert.equal((await f.run(approval)).status, 200);
  assert.equal(f.posted.length, 1);
});

test("an uncertain provider call is recorded and never retried", async () => {
  const f = fixture(true, true);
  await f.stage();
  assert.equal((await f.run(f.approve())).status, 202);
  assert.equal(f.current().status, "needs_review");
  await f.run(f.approve());
  assert.equal(f.posted.length, 1);
});

test("only the Page photos API receives multipart organic content and no redirect is followed", async () => {
  const f = fixture();
  await f.stage();
  const mockFetch: typeof fetch = async (url, options) => {
    assert.equal(url, "https://graph.facebook.com/v27.0/123456789/photos");
    const body = options?.body as FormData;
    assert.equal(body.get("published"), "true");
    assert.equal(body.get("caption"), draftData.caption);
    assert.ok(body.get("source") instanceof Blob);
    assert.equal(options?.redirect, "error");
    return Response.json({ post_id: pageId + "_4321" });
  };
  assert.equal(await postFacebookPhoto(f.current(), "synthetic-token", "v27.0", mockFetch), pageId + "_4321");
  await assert.rejects(postFacebookPhoto(f.current(), "synthetic-token", "v27.0", async () => Response.json({ id: "12" })));
});
