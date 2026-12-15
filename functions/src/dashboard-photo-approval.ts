export type PhotoReviewResult = { status: "published" | "publish_uncertain"; postId?: string; verifiedAt?: number };
type Claim = { state: "claimed" } | { state: "unavailable" | "already_claimed" };
type Runtime = {
  ownerUid?: string; enabled: boolean; pageId: string;
  claim: (id: string, digest: string, uid: string) => Promise<Claim>;
  publish: () => Promise<string>;
  verify: (postId: string) => Promise<boolean>;
  finish: (id: string, result: PhotoReviewResult) => Promise<void>;
  now: () => number;
};
export async function approveDashboardPhoto(raw: string, rt: Runtime) {
  const response = (status: number, body: object) => ({ status, body });
  if (!rt.ownerUid) return response(403, { error: "Only the signed-in owner can publish." });
  if (!rt.enabled || rt.pageId !== "1502064836325065") return response(503, { error: "Photo publishing is off." });
  if (Buffer.byteLength(raw) > 2048) return response(413, { error: "Approval request is too large." });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return response(400, { error: "Invalid approval." }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return response(400, { error: "Invalid approval." });
  const { id, digest } = body as Record<string, unknown>;
  if (Object.keys(body).length !== 2 || typeof id !== "string" ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) || typeof digest !== "string" ||
      !/^[a-f0-9]{64}$/.test(digest)) return response(400, { error: "An exact photo and caption are required." });
  const claim = await rt.claim(id, digest, rt.ownerUid);
  if (claim.state !== "claimed") return response(409, { error: "Photo is private, changed, paused, or already processed. Check its status before trying again." });
  let postId: string | undefined;
  let result: PhotoReviewResult;
  try {
    const candidate = await rt.publish();
    if (!new RegExp("^" + rt.pageId + "_[0-9]{5,32}$").test(candidate)) throw new Error();
    postId = candidate;
    if (!await rt.verify(postId)) throw new Error();
    result = { status: "published", postId, verifiedAt: rt.now() };
  } catch {
    result = { status: "publish_uncertain", ...(postId ? { postId } : {}) };
  }
  // Claim is never cleared or automatically retried, including if recording the result fails.
  await rt.finish(id, result);
  return response(result.status === "published" ? 200 : 202, result);
}
