import assert from "node:assert/strict";
import test from "node:test";
import { createHash, createHmac } from "node:crypto";
import { handleMetaPageDraft, photoDraftBlock, metaPageDraftApprovalMessage, sendUnpublishedMetaPhoto, type MetaPageDraftResult } from "./meta-page-draft.ts";
import type { PrivatePhotoDraft } from "./private-photo-draft.ts";

const id = "3f605fcc-751e-4a9a-a83e-9f4439b363ff";
const pageId = "123456789";
const now = 2_000_000_000_000;
const expires = now + 1000;
const key = "a".repeat(64);
const imageBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+b6a0AAAAASUVORK5CYII=";
const imageType = "image/png";
const hash = (x: string | Buffer) => createHash("sha256").update(x).digest("hex");
function setup(caption = "Sevenfold dashboard demo") {
  const digest = hash(JSON.stringify(["edtl:private-photo:v1", id, caption, imageType, hash(Buffer.from(imageBase64, "base64"))]));
  const draft: PrivatePhotoDraft = { id, digest, caption, imageBase64, imageType, createdAt: now, status: "private_draft" };
  const approval = (dest: string, end: number) => end + "." + createHmac("sha256", Buffer.from(key, "hex"))
    .update(metaPageDraftApprovalMessage(id, digest, dest, end)).digest("hex");
  const req = { method: "POST", path: "/handoff", raw: JSON.stringify({ id, digest }), approval: approval(pageId, expires) };
  let sent = 0, claims = 0, saved: { status: "sending" } | MetaPageDraftResult | undefined;
  const rt = {
    pageId, enabled: true, approvalKey: key, now: () => now,
    load: async () => draft,
    claim: async () => {
      if (saved) return { claimed: false as const, existing: saved };
      claims++;
      saved = { status: "sending" };
      return { claimed: true as const };
    },
    finish: async (_id: string, result: MetaPageDraftResult) => { saved = result; },
    send: async () => { sent++; return { status: "unpublished_post" as const, mediaId: "123456", postId: pageId + "_678901" }; },
  };
  return { rt, req, draft, approval, counts: () => [claims, sent] };
}
const yes = (body: object) => new Response(JSON.stringify(body), { status: 200 });
const bodyStatus = (r: Awaited<ReturnType<typeof handleMetaPageDraft>>) => "status" in r.body ? r.body.status : undefined;
const url = (path: string) => "https://graph.facebook.com/v27.0" + path;

test("disabled, unsigned, expired, wrong Page and publish routes never claim a draft", async () => {
  const { rt, req, counts, approval } = setup();
  assert.equal((await handleMetaPageDraft(req, { ...rt, enabled: false })).status, 503);
  assert.equal((await handleMetaPageDraft({ ...req, path: "/publish" }, rt)).status, 404);
  assert.equal((await handleMetaPageDraft({ ...req, approval: undefined }, rt)).status, 403);
  assert.equal((await handleMetaPageDraft({ ...req, approval: approval(pageId, now) }, rt)).status, 403);
  assert.equal((await handleMetaPageDraft({ ...req, approval: approval("987654321", expires) }, rt)).status, 403);
  assert.deepEqual(counts(), [0, 0]);
});

test("known private review copy and edited contents cannot leave EDTL", async () => {
  const x = setup("PRIVATE REVIEW ONLY — offer not active");
  assert.equal((await handleMetaPageDraft(x.req, x.rt)).status, 409);
  const y = setup();
  y.draft.caption = "Altered after approval";
  assert.equal((await handleMetaPageDraft(y.req, y.rt)).status, 409);
  assert.deepEqual(y.counts(), [0, 0]);
});

test("claim once and never resend the same approved draft", async () => {
  const { req, rt, counts } = setup();
  assert.equal(bodyStatus(await handleMetaPageDraft(req, rt)), "unpublished_post");
  assert.equal(bodyStatus(await handleMetaPageDraft(req, rt)), "unpublished_post");
  assert.deepEqual(counts(), [1, 1]);
});

test("uncertain result is held for manual review with no automatic second try", async () => {
  const { req, rt, counts } = setup();
  const uncertain = { ...rt, send: async () => { throw new Error("timeout"); } };
  assert.equal(bodyStatus(await handleMetaPageDraft(req, uncertain)), "needs_review");
  assert.equal(bodyStatus(await handleMetaPageDraft(req, rt)), "needs_review");
  assert.deepEqual(counts(), [1, 0]);
});

test("unexpected photo post ID is not followed by a second post; wrong Page gets no upload", async () => {
  const { draft } = setup();
  let calls = 0;
  const unexpectedPost: typeof fetch = async () =>
    yes(++calls === 1 ? { id: pageId } : { id: "123456", post_id: pageId + "_678901" });
  assert.deepEqual(await sendUnpublishedMetaPhoto(draft, pageId, "v27.0", "test-token", unexpectedPost),
    { status: "needs_review", mediaId: "123456" });
  assert.equal(calls, 2);
  calls = 0;
  const wrong: typeof fetch = async () => { calls++; return yes({ id: "987654321" }); };
  await assert.rejects(sendUnpublishedMetaPhoto(draft, pageId, "v27.0", "test-token", wrong));
  assert.equal(calls, 1);
});

test("feed status that is not demonstrably unpublished needs review", async () => {
  const { draft } = setup();
  let calls = 0;
  const fetchStub: typeof fetch = async () => {
    calls++;
    if (calls === 1) return yes({ id: pageId });
    if (calls === 2) return yes({ id: "123456" });
    if (calls === 3) return yes({ id: pageId + "_678901" });
    return yes({ id: pageId + "_678901", is_published: true });
  };
  assert.deepEqual(await sendUnpublishedMetaPhoto(draft, pageId, "v27.0", "test-token", fetchStub),
    { status: "needs_review", mediaId: "123456", postId: pageId + "_678901" });
});

import { approvedReel } from "./dashboard-meta-reel.ts";
import { reelApprovalText } from "../../src/lib/meta-reel.ts";
import type { PlannedPost } from "../../src/lib/types.ts";

test("dashboard Reel approval binds the saved content and the ready state", () => {
  const post: PlannedPost = {
    id: "fixture", day: 1, horizon: 30, theme: "Test", hook: "", script: "",
    caption: "A Sevenfold review draft", platforms: ["facebook"], generateVideo: true,
    aiGenerated: true, status: "awaiting_approval", videoUrl: "https://heygen-resources-prod.s3.amazonaws.com/fixture.mp4",
  };
  const digest = hash(reelApprovalText(post));
  assert.equal(approvedReel(post, post.id, digest), true);
  assert.equal(approvedReel({ ...post, caption: "Changed" }, post.id, digest), false);
  assert.equal(approvedReel({ ...post, status: "facebook_drafting" }, post.id, digest), false);
  assert.equal(approvedReel({ ...post, aiGenerated: false }, post.id, digest), false);
  const bad = { ...post, videoUrl: "https://heygen-resources-prod.s3.amazonaws.com.invalid/fixture.mp4" };
  assert.equal(approvedReel(bad, bad.id, hash(reelApprovalText(bad))), false);
});

test("dashboard photo authorization is server-provided, not a request body field", async () => {
  const x = setup();
  const unsigned = { ...x.req, approval: undefined };
  assert.equal((await handleMetaPageDraft(unsigned, x.rt)).status, 403);
  const payload = JSON.parse(x.req.raw);
  assert.equal((await handleMetaPageDraft({ ...unsigned, raw: JSON.stringify({ ...payload, ownerApproved: true }) }, x.rt)).status, 400);
});

// The HTTP entry points and runner wiring are the boundary, not just the adapter.
test("EDTL entry points have no public photo dispatch or unattended Reel approval", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const worker = readFileSync(new URL("../../.github/workflows/daily-run.yml", import.meta.url), "utf8");
  assert.doesNotMatch(source, /postFacebookPhoto\(/);
  assert.match(source, /const allowLive = false/);
  assert.match(source, /reply\(410,/);
  assert.doesNotMatch(source, /trustedQueue|where\("metaAutoState", "==", "queued"\)/);
  assert.match(worker, /FACEBOOK_DRAFT_ENABLED: "false"/);
});

test("photo handoff uploads media then creates an unpublished feed post without retry", async () => {
  const { draft } = setup();
  for (const reject of [false, true]) {
    const calls: string[] = [];
    const provider: typeof fetch = async (url, init) => {
      const pathname = new URL(String(url)).pathname;
      calls.push(pathname);
      if (pathname.endsWith("/me")) return yes({ id: pageId });
      if (pathname.endsWith("/photos")) {
        assert.equal(init?.method, "POST");
        const form = init?.body as FormData;
        assert.equal(form.get("published"), "false");
        assert.equal((form.get("source") as File).type, "image/png");
        return yes({ id: "123456" });
      }
      if (pathname.endsWith("/feed")) {
        const body = init?.body as URLSearchParams;
        assert.equal(init?.method, "POST");
        assert.equal(body.get("published"), "false");
        assert.equal(body.get("message"), draft.caption);
        assert.equal(body.get("scheduled_publish_time"), null);
        assert.deepEqual(JSON.parse(body.get("attached_media")!), [{ media_fbid: "123456" }]);
        return reject ? new Response(null, { status: 500 }) : yes({ id: pageId + "_678901" });
      }
      assert.equal(init?.method, "GET");
      return yes({ id: pageId + "_678901", is_published: false });
    };
    const result = await sendUnpublishedMetaPhoto(draft, pageId, "v27.0", "test-token", provider);
    assert.equal(result.status, reject ? "needs_review" : "unpublished_post");
    assert.equal(calls.filter(call => call.endsWith("/feed")).length, 1);
    assert.equal(calls.length, reject ? 3 : 4);
  }
});

test("signed chat approval binds media kind, bytes, expiry and draft-only domain", async () => {
  const { generateKeyPairSync, sign } = await import("node:crypto");
  const { pageId, verifyDraftApproval, approvalDomain } = await import("./chat-draft-approval.ts");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const key = publicKey.export({ type: "spki", format: "der" }).toString("base64url");
  const data = { version: 1, kind: "reel", pageId, id: "draft-1", digest: "a".repeat(64), nonce: "b".repeat(32), expiresAt: now + 10_000 };
  const raw = JSON.stringify(data);
  const signature = sign(null, Buffer.from(approvalDomain + raw), privateKey).toString("base64url");
  assert.deepEqual(verifyDraftApproval(raw, signature, key, "reel", now), data);
  assert.equal(verifyDraftApproval(raw, signature, key, "photo", now), null);
  assert.equal(verifyDraftApproval(raw + " ", signature, key, "reel", now), null);
  assert.equal(verifyDraftApproval(raw, signature, key, "reel", data.expiresAt), null);
  const legacy = sign(null, Buffer.from("EDTL:photo-approval:v1\n" + raw), privateKey).toString("base64url");
  assert.equal(verifyDraftApproval(raw, legacy, key, "reel", now), null);
});

test("chat draft sender dry runs both formats without a key or dispatch", async () => {
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const script = fileURLToPath(new URL("../../scripts/send-approved-meta-draft.mjs", import.meta.url));
  for (const kind of ["photo", "reel"]) {
    const result = spawnSync(process.execPath, [script, "--kind", kind, "--id", "draft-1",
      "--digest", "a".repeat(64), "--approval-ref", "verified-chat-event-1"], { encoding: "utf8", env: { NODE_ENV: "test" } });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { mode: "dry_run", kind, id: "draft-1", pageId: "1502064836325065", sent: false });
  }
});

test("Page credential health distinguishes Meta codes and rejects unknown identity", async () => {
  const { classifyMetaIdentity, checkMetaIdentity, metaHealthLabels } = await import("../../src/lib/meta-health.ts");
  const expected = "1502064836325065";
  assert.equal(classifyMetaIdentity(200, { id: expected }, expected), "healthy");
  assert.equal(classifyMetaIdentity(200, { id: "123456" }, expected), "wrong_page");
  assert.equal(classifyMetaIdentity(400, { error: { code: 190, message: "sensitive-token" } }, expected), "credential_invalid");
  assert.equal(classifyMetaIdentity(400, { error: { code: 10 } }, expected), "permissions");
  assert.equal(classifyMetaIdentity(503, { error: { code: 10 } }, expected), "transient");
  assert.equal(classifyMetaIdentity(400, { error: { code: 613 } }, expected), "transient");
  assert.equal(Object.values(metaHealthLabels).join(" ").includes("sensitive-token"), false);
  const requester: typeof fetch = async () => { throw new Error("sensitive-token"); };
  assert.equal(await checkMetaIdentity(expected, "v27.0", "test-token", requester), "transient");
});


test("photo pilot is expiring, exact, signed and never overrides pause", () => {
  const approval = { id: "9d3c577d-1c98-5181-80d0-3b15ef287166", digest: "a".repeat(64) };
  const expiry = 1797474600000, now = expiry - 5000;
  const config = `${approval.id}:${approval.digest}:${expiry}`;
  const dry = { dryRun: true, killSwitch: false };
  assert.equal(photoDraftBlock(dry, true, approval, config, now), null);
  assert.equal(photoDraftBlock(dry, true, approval, config, expiry), "dry_run");
  assert.equal(photoDraftBlock(dry, true, null, config, now), "dry_run");
  assert.equal(photoDraftBlock(dry, true, { ...approval, digest: "b".repeat(64) }, config, now), "dry_run");
  assert.equal(photoDraftBlock(dry, true, approval, "", now), "dry_run");
  assert.equal(photoDraftBlock({ dryRun: true, killSwitch: true }, true, approval, config, now), "paused");
  assert.equal(photoDraftBlock(undefined, true, approval, config, now), "paused");
  assert.equal(photoDraftBlock(dry, false, approval, config, now), "disabled");
  assert.equal(photoDraftBlock({ dryRun: false, killSwitch: false }, true, null, "", now), null);
});
