import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { handlePrivatePhotoDraft, matchesPublicPhotoReview, type PrivatePhotoDraft } from "./private-photo-draft.ts";

const token = "t".repeat(43);
const secretHash = createHash("sha256").update(token).digest("hex");
const imageBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+b6a0AAAAASUVORK5CYII=";
const body = { id: "3f605fcc-751e-4a9a-a83e-9f4439b363ff", caption: "Private preview", imageType: "image/png", imageBase64 };
const valid = { method: "POST", path: "/draft", token, raw: JSON.stringify(body) };
function setup() {
  const db = new Map<string, PrivatePhotoDraft>();
  return { db, rt: {
    secretHash, now: () => 11,
    async create(d: PrivatePhotoDraft): Promise<"exists" | "created"> {
      if (db.has(d.id)) return "exists";
      db.set(d.id, d);
      return "created";
    },
  } };
}

test("private staging saves the exact image and caption in one create-only record", async () => {
  const { db, rt } = setup();
  const out = await handlePrivatePhotoDraft(valid, rt);
  assert.equal(out.status, 201);
  assert.deepEqual(Object.keys(out.body).sort(), ["digest", "id", "status"]);
  const saved = db.get(body.id);
  assert.equal(saved?.status, "private_draft");
  assert.equal(saved?.caption, body.caption);
  assert.equal(saved?.imageBase64, imageBase64);
  assert.equal(saved?.createdAt, 11);
  assert.equal(saved && "pageId" in saved, false);
});

test("missing, bad, or unconfigured draft credentials cause no writes", async () => {
  const { db, rt } = setup();
  assert.equal((await handlePrivatePhotoDraft({ ...valid, token: undefined }, rt)).status, 401);
  assert.equal((await handlePrivatePhotoDraft({ ...valid, token: "r".repeat(43) }, rt)).status, 401);
  assert.equal((await handlePrivatePhotoDraft(valid, { ...rt, secretHash: "" })).status, 401);
  assert.equal(db.size, 0);
});

test("publish, list, delete and update are not exposed", async () => {
  const { db, rt } = setup();
  for (const path of ["/publish", "/review", "/list"]) {
    assert.equal((await handlePrivatePhotoDraft({ ...valid, path }, rt)).status, 404);
  }
  for (const method of ["GET", "DELETE", "PATCH", "PUT"]) {
    assert.equal((await handlePrivatePhotoDraft({ ...valid, method }, rt)).status, 405);
  }
  assert.equal(db.size, 0);
});

test("caller cannot choose publish state, destination or add an arbitrary field", async () => {
  const { db, rt } = setup();
  for (const extra of [{ status: "published" }, { pageId: "12345678" }, { approved: true }]) {
    assert.equal((await handlePrivatePhotoDraft({ ...valid, raw: JSON.stringify({ ...body, ...extra }) }, rt)).status, 400);
  }
  assert.equal(db.size, 0);
});

test("oversized bodies and wrong image content are rejected", async () => {
  const { db, rt } = setup();
  assert.equal((await handlePrivatePhotoDraft({ ...valid, raw: "x".repeat(705_001) }, rt)).status, 413);
  assert.equal((await handlePrivatePhotoDraft({ ...valid, raw: JSON.stringify({ ...body, imageType: "image/jpeg" }) }, rt)).status, 400);
  assert.equal(db.size, 0);
});

test("replays and edits cannot overwrite a draft", async () => {
  const { db, rt } = setup();
  assert.equal((await handlePrivatePhotoDraft(valid, rt)).status, 201);
  assert.equal((await handlePrivatePhotoDraft(valid, rt)).status, 409);
  assert.equal((await handlePrivatePhotoDraft({
    ...valid, raw: JSON.stringify({ ...body, caption: "changed" }),
  }, rt)).status, 409);
  assert.equal(db.get(body.id)?.caption, body.caption);
});

test("only an explicitly final Facebook draft is queued, never private review artwork", async () => {
  const { db, rt } = setup();
  const send = (extra: object) => handlePrivatePhotoDraft({ ...valid, raw: JSON.stringify({ ...body, ...extra }) }, rt);
  assert.equal((await send({ destination: "published" })).status, 400);
  assert.equal((await send({ destination: "facebook_draft", caption: "Private review only" })).status, 400);
  assert.equal(db.size, 0);
  assert.equal((await send({ destination: "facebook_draft", caption: "Sevenfold paper supplies" })).status, 201);
  assert.equal(db.get(body.id)?.publicationIntent, "owner_approval");
  assert.equal(Object.hasOwn(db.get(body.id)!, "metaAutoState"), false);
  const privateOnly = setup();
  await handlePrivatePhotoDraft(valid, privateOnly.rt);
  assert.equal(privateOnly.db.get(body.id)?.publicationIntent, undefined);
});

test("dashboard can save, but neither path can publish and private or changed content cannot be approved", async () => {
  const { db, rt } = setup();
  const raw = JSON.stringify({ ...body, caption: "Sevenfold catalog", destination: "facebook_photo" });
  const out = await handlePrivatePhotoDraft({ ...valid, raw, token: undefined, verifiedOwner: true }, rt);
  assert.equal(out.status, 201);
  const item = db.get(body.id)!;
  assert.equal(matchesPublicPhotoReview(item, item.id, item.digest), true);
  assert.equal(matchesPublicPhotoReview({ ...item, caption: "changed" }, item.id, item.digest), false);
  assert.equal(matchesPublicPhotoReview({ ...item, publicationIntent: undefined }, item.id, item.digest), false);
  assert.equal(matchesPublicPhotoReview({ ...item, caption: "Diagnostic only. Please do not publish." }, item.id, item.digest), false);
  assert.equal((await handlePrivatePhotoDraft({ ...valid, path: "/publish", verifiedOwner: true }, rt)).status, 404);
});
