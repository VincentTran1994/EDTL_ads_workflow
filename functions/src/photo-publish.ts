import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const PHOTO_MAX_BODY = 705_000;
const MAX_IMAGE = 512 * 1024;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const digest = /^[a-f0-9]{64}$/;

export type PhotoImageType = "image/png" | "image/jpeg";
export type PhotoDraft = {
  id: string; digest: string; pageId: string; caption: string; imageBase64: string;
  imageType: PhotoImageType; createdAt: number; status: "draft" | "publishing" | "published" | "needs_review";
  postId?: string;
};
type Attempt = { status: "published"; postId: string } | { status: "needs_review" };
export interface PhotoStore {
  stage(draft: PhotoDraft): Promise<PhotoDraft>;
  get(id: string): Promise<PhotoDraft | null>;
  claim(id: string, digest: string, now: number): Promise<PhotoDraft | null>;
  finish(id: string, digest: string, attempt: Attempt, now: number): Promise<void>;
}
type Input = { method: string; path: string; token?: string; approval?: string; raw: string };
type Runtime = {
  pageId: string; stageHash: string; approvalKey: string; enabled: boolean;
  now: () => number; store: PhotoStore; publish: (draft: PhotoDraft) => Promise<string>;
};

const sha = (v: string | Buffer) => createHash("sha256").update(v).digest("hex");
const equalDigest = (a: string, b: string) =>
  digest.test(a) && digest.test(b) && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
const reply = (status: number, body: object) => ({ status, body });
const err = (status: number, error: string) => reply(status, { error });
const view = ({ id, digest, status, postId }: PhotoDraft) => ({ id, digest, status, ...(postId ? { postId } : {}) });

export function validatePhoto(raw: unknown, type: unknown) {
  if (typeof raw !== "string" || raw.length > Math.ceil(MAX_IMAGE / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return null;
  const bytes = Buffer.from(raw, "base64");
  if (bytes.length > MAX_IMAGE || bytes.length < 16 || bytes.toString("base64") !== raw) return null;
  const png = bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
  const jpeg = bytes.subarray(0, 3).toString("hex") === "ffd8ff";
  return (type === "image/png" && png) || (type === "image/jpeg" && jpeg) ? bytes : null;
}

export function approvalMessage(draft: Pick<PhotoDraft, "id" | "digest" | "pageId">, expires: number) {
  return ["edtl:facebook:organic-photo:v1", draft.id, draft.digest, draft.pageId, String(expires)].join("\n");
}

function validApproval(encoded: string | undefined, draft: PhotoDraft, key: string, now: number) {
  // Separate secret, not usable by draft or read clients. Sign only after an
  // authenticated owner has approved the exact preview. Five-minute lifetime.
  if (!/^[a-f0-9]{64}$/.test(key)) return false;
  const match = /^(\d{13})\.([a-f0-9]{64})$/.exec(encoded ?? "");
  if (!match) return false;
  const expires = Number(match[1]);
  if (expires <= now || expires > now + 300_000) return false;
  const expected = createHmac("sha256", Buffer.from(key, "hex")).update(approvalMessage(draft, expires)).digest("hex");
  return equalDigest(match[2]!, expected);
}

export async function handlePhotoPublish(req: Input, rt: Runtime) {
  if (req.method !== "POST") return err(405, "Use POST.");
  if (req.path !== "/draft" && req.path !== "/publish") return err(404, "Unknown action.");
  if (Buffer.byteLength(req.raw, "utf8") > PHOTO_MAX_BODY) return err(413, "Image too large.");
  if (!/^\d{5,32}$/.test(rt.pageId)) return err(503, "Facebook destination is not configured.");
  let body: Record<string, unknown>;
  try {
    const raw: unknown = JSON.parse(req.raw);
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error();
    body = raw as Record<string, unknown>;
  } catch { return err(400, "Invalid request."); }
  if (typeof body.id !== "string" || !uuid.test(body.id)) return err(400, "A draft UUID is required.");

  if (req.path === "/draft") {
    if (!req.token || !/^[A-Za-z0-9_-]{43,128}$/.test(req.token) || !equalDigest(sha(req.token), rt.stageHash)) {
      return err(401, "Draft access denied.");
    }
    if (Object.keys(body).some(k => !["id", "caption", "imageBase64", "imageType"].includes(k))) return err(400, "Unknown draft field.");
    if (typeof body.caption !== "string" || !body.caption.trim() || body.caption.length > 2200) return err(400, "Invalid caption.");
    const bytes = validatePhoto(body.imageBase64, body.imageType);
    if (!bytes) return err(400, "Provide a PNG or JPEG up to 512 KiB.");
    const draft: PhotoDraft = {
      id: body.id, caption: body.caption, pageId: rt.pageId, imageType: body.imageType as PhotoImageType,
      imageBase64: body.imageBase64 as string, createdAt: rt.now(), status: "draft",
      digest: sha(JSON.stringify([body.id, rt.pageId, body.caption, body.imageType, sha(bytes)])),
    };
    const saved = await rt.store.stage(draft);
    if (!equalDigest(saved.digest, draft.digest)) return err(409, "This draft ID is already bound to different content. Stage a new draft.");
    return reply(200, view(saved));
  }

  if (!rt.enabled) return err(503, "Live photo publishing is disabled.");
  if (Object.keys(body).some(k => !["id", "digest"].includes(k))) return err(400, "Unknown publish field.");
  if (typeof body.digest !== "string" || !digest.test(body.digest)) return err(400, "The approved draft digest is required.");
  const existing = await rt.store.get(body.id);
  if (!existing || existing.pageId !== rt.pageId || !validApproval(req.approval, existing, rt.approvalKey, rt.now())) {
    return err(403, "Current owner approval is required.");
  }
  if (!equalDigest(existing.digest, body.digest)) return err(409, "Draft does not match the approved preview.");
  if (existing.status !== "draft") return reply(200, view(existing));

  const claimed = await rt.store.claim(existing.id, existing.digest, rt.now());
  if (!claimed) return err(409, "Another request has already claimed this draft. Check the dashboard.");
  let attempt: Attempt;
  try {
    const postId = await rt.publish(claimed);
    if (!/^\d+_\d+$/.test(postId) || !postId.startsWith(rt.pageId + "_")) throw new Error();
    attempt = { status: "published", postId };
  } catch {
    // Timeouts and incomplete provider responses might already have posted.
    // Never return the draft to the queue or auto-retry it.
    attempt = { status: "needs_review" };
  }
  await rt.store.finish(existing.id, existing.digest, attempt, rt.now());
  return reply(attempt.status === "published" ? 200 : 202,
    { id: existing.id, digest: existing.digest, ...attempt });
}

export async function postFacebookPhoto(draft: PhotoDraft, token: string, version: string, transport = fetch) {
  if (!/^v\d{1,2}\.\d+$/.test(version) || !/^\d{5,32}$/.test(draft.pageId) || !token.trim()) {
    throw new Error("Posting identity is not configured.");
  }
  const form = new FormData();
  const bytes = Buffer.from(draft.imageBase64, "base64");
  form.set("source", new Blob([new Uint8Array(bytes)], { type: draft.imageType }),
    draft.imageType === "image/png" ? "promotion.png" : "promotion.jpg");
  form.set("caption", draft.caption);
  form.set("published", "true");
  const res = await transport(`https://graph.facebook.com/${version}/${draft.pageId}/photos`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(12_000), body: form,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error("Facebook did not confirm publication.");
  const body = await res.json() as { post_id?: unknown };
  if (typeof body.post_id !== "string") throw new Error("Facebook did not return the Page post ID.");
  return body.post_id;
}
