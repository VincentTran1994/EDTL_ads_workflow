import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { validatePhoto } from "./photo-publish.ts";
import type { PrivatePhotoDraft } from "./private-photo-draft.ts";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;
const numericId = /^\d{5,32}$/;
const hash = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex");

export type MetaPageDraftResult = {
  status: "unpublished_post" | "unpublished_media" | "needs_review" | "published";
  mediaId?: string;
  postId?: string;
};
type Transfer = { status: "sending" } | MetaPageDraftResult;
type Input = { method: string; path: string; raw: string; approval?: string; ownerApproved?: boolean };
type Runtime = {
  pageId: string; approvalKey: string; enabled: boolean; now: () => number;
  load: (id: string) => Promise<PrivatePhotoDraft | null>;
  claim: (id: string, digest: string) => Promise<{ claimed: true } | { claimed: false; existing: Transfer }>;
  finish: (id: string, result: MetaPageDraftResult) => Promise<void>;
  send: (draft: PrivatePhotoDraft) => Promise<MetaPageDraftResult>;
};

export function metaPageDraftApprovalMessage(id: string, digest: string, pageId: string, expires: number) {
  return ["edtl:meta:unpublished-photo:v1", id, digest, pageId, String(expires)].join("\n");
}

function approved(approval: string | undefined, id: string, digest: string, rt: Runtime) {
  if (!sha.test(rt.approvalKey)) return false;
  const match = /^(\d{13})\.([a-f0-9]{64})$/.exec(approval ?? "");
  if (!match) return false;
  const expires = Number(match[1]), now = rt.now();
  if (expires <= now || expires > now + 300_000) return false;
  const expected = createHmac("sha256", Buffer.from(rt.approvalKey, "hex"))
    .update(metaPageDraftApprovalMessage(id, digest, rt.pageId, expires)).digest();
  return timingSafeEqual(expected, Buffer.from(match[2]!, "hex"));
}

const error = (status: number, reason: string) => ({ status, body: { error: reason } });
export async function handleMetaPageDraft(req: Input, rt: Runtime) {
  if (req.path !== "/handoff") return error(404, "Unknown action.");
  if (req.method !== "POST") return error(405, "Use POST.");
  if (!rt.enabled || !numericId.test(rt.pageId)) return error(503, "Meta draft handoff is disabled.");
  if (Buffer.byteLength(req.raw, "utf8") > 2048) return error(413, "Request too large.");
  let body: Record<string, unknown>;
  try {
    const data: unknown = JSON.parse(req.raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
    body = data as Record<string, unknown>;
  } catch { return error(400, "Invalid request."); }

  const { id, digest } = body;
  if (Object.keys(body).some(k => !["id", "digest"].includes(k)) ||
      typeof id !== "string" || !uuid.test(id) || typeof digest !== "string" || !sha.test(digest)) {
    return error(400, "An exact draft ID and digest are required.");
  }
  if (req.ownerApproved !== true && !approved(req.approval, id, digest, rt)) return error(403, "Owner approval for Meta draft handoff is required.");
  const draft = await rt.load(id);
  if (!draft || draft.id !== id || draft.status !== "private_draft") return error(404, "Private draft not found.");
  const image = validatePhoto(draft.imageBase64, draft.imageType);
  if (!image || draft.digest !== digest ||
      hash(JSON.stringify(["edtl:private-photo:v1", id, draft.caption, draft.imageType, hash(image)])) !== digest) {
    return error(409, "The saved image or caption does not match the approved draft.");
  }
  if (/private review only|not a live offer|offer not active/i.test(draft.caption)) {
    return error(409, "This item is marked private review only. Prepare and approve a separate Meta-ready draft.");
  }
  const claim = await rt.claim(id, digest);
  if (!claim.claimed) return { status: 200, body: { id, ...claim.existing } };

  let result: MetaPageDraftResult;
  try { result = await rt.send(draft); }
  catch { result = { status: "needs_review" }; }
  await rt.finish(id, result);
  return { status: 200, body: { id, ...result } };
}

async function metaJson<T>(response: Response): Promise<T> {
  if (!response.ok) throw new Error("Meta did not confirm the request.");
  const text = await response.text();
  if (text.length > 16_384) throw new Error("Unexpected Meta response.");
  const data: unknown = JSON.parse(text);
  if (!data || typeof data !== "object" || Array.isArray(data) || "error" in data) {
    throw new Error("Unexpected Meta response.");
  }
  return data as T;
}

// Owner-approved draft handoff is separate from the automated worker's dry-run.
export function photoDraftBlock(
  settings: { killSwitch?: unknown } | undefined,
  enabled: boolean,
): "disabled" | "paused" | null {
  if (!enabled) return "disabled";
  if (settings?.killSwitch !== false) return "paused";
  return null;
}

export async function sendUnpublishedMetaPhoto(
  draft: PrivatePhotoDraft, pageId: string, version: string, pageToken: string,
  requester: typeof fetch = fetch,
): Promise<MetaPageDraftResult> {
  if (!numericId.test(pageId) || !/^v\d{1,3}\.\d{1,3}$/.test(version) || !pageToken.trim()) {
    throw new Error("Meta draft destination is not configured.");
  }
  const bytes = validatePhoto(draft.imageBase64, draft.imageType);
  if (!bytes) throw new Error("Saved image is invalid.");
  const base = "https://graph.facebook.com/" + version;
  const headers = { Authorization: "Bearer " + pageToken };
  const existingPage = await metaJson<{ id?: unknown }>(await requester(base + "/me?fields=id", {
    method: "GET", headers, redirect: "error", signal: AbortSignal.timeout(6000),
  }));
  if (existingPage.id !== pageId) throw new Error("Page token did not match the configured Page.");
  const form = new FormData();
  form.set("published", "false");
  form.set("source", new Blob([Uint8Array.from(bytes)], { type: draft.imageType }),
    draft.imageType === "image/png" ? "draft.png" : "draft.jpg");
  const photo = await metaJson<{ id?: unknown; post_id?: unknown }>(await requester(base + "/" + pageId + "/photos", {
    method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(12_000), body: form,
  }));
  if (typeof photo.id !== "string" || !numericId.test(photo.id)) {
    throw new Error("Meta did not return a photo ID.");
  }
  // If Meta created a post during the media-only upload, don't create a duplicate.
  if (photo.post_id != null) return { status: "needs_review", mediaId: photo.id };
  let postId: unknown;
  try {
    const attached = await metaJson<{ id?: unknown }>(await requester(base + "/" + pageId + "/feed", {
      method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(12_000),
      body: new URLSearchParams({ published: "false", unpublished_content_type: "DRAFT", message: draft.caption,
        attached_media: JSON.stringify([{ media_fbid: photo.id }]) }),
    }));
    postId = attached.id;
  } catch { return { status: "needs_review", mediaId: photo.id }; }
  if (typeof postId !== "string" || !new RegExp("^" + pageId + "_\\d{5,32}$").test(postId)) {
    return { status: "needs_review", mediaId: photo.id };
  }
  const details = { mediaId: photo.id, postId };
  try {
    const post = await metaJson<{ id?: unknown; is_published?: unknown }>(await requester(
      base + "/" + postId + "?fields=id,is_published",
      { method: "GET", headers, redirect: "error", signal: AbortSignal.timeout(6000) },
    ));
    if (post.id === postId && post.is_published === false) return { status: "unpublished_post", ...details };
  } catch { /* Provider wrote something. Preserve the IDs and require manual review. */ }
  return { status: "needs_review", ...details };
}

/** Promote only the exact already-verified Page post and reconcile uncertain writes by reading, never rewriting. */
export async function publishVerifiedMetaPhoto(
  source: MetaPageDraftResult, page: string, version: string, token: string,
  beforeWrite: (ids: {mediaId:string;postId:string}) => Promise<void>, requester: typeof fetch = fetch,
): Promise<MetaPageDraftResult> {
  const {mediaId,postId}=source;
  if (source.status !== "unpublished_post" || page !== "1502064836325065" ||
      !/^v\d{1,3}\.\d{1,3}$/.test(version) || !token.trim() || !mediaId || !numericId.test(mediaId) ||
      !postId || !/^1502064836325065_\d{5,32}$/.test(postId)) return {...source,status:"needs_review"};
  const ids={mediaId,postId}, target="https://graph.facebook.com/"+version+"/"+postId;
  const headers={Authorization:"Bearer "+token};
  const read=async()=>metaJson<{id?:unknown;is_published?:unknown}>(await requester(target+"?fields=id,is_published",{
    method:"GET",headers,redirect:"error",signal:AbortSignal.timeout(6000),
  }));
  try {
    const before=await read();
    if(before.id!==postId||before.is_published!==false)return {status:"needs_review",...ids};
    await beforeWrite(ids);
  } catch { return {status:"needs_review",...ids}; }
  try {
    await requester(target,{method:"POST",headers,redirect:"error",signal:AbortSignal.timeout(12000),
      body:new URLSearchParams({is_published:"true"})});
  } catch { /* Ambiguous transport outcome: do not retry the write. */ }
  try {
    const after=await read();
    if(after.id===postId&&after.is_published===true)return {status:"published",...ids};
  } catch { /* Leave the known IDs for manual reconciliation. */ }
  return {status:"needs_review",...ids};
}
