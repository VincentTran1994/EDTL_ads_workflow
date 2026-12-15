import { createHash, timingSafeEqual } from "node:crypto";
import { PHOTO_MAX_BODY, validatePhoto, type PhotoImageType } from "./photo-publish.ts";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sha = (v: string | Buffer) => createHash("sha256").update(v).digest("hex");

export type PrivatePhotoDraft = {
  id: string;
  caption: string;
  imageBase64: string;
  imageType: PhotoImageType;
  digest: string;
  status: "private_draft";
  createdAt: number;
  publicationIntent?: "owner_approval";
};

type Input = { method: string; path: string; token?: string; verifiedOwner?: boolean; raw: string };
type Runtime = {
  secretHash: string;
  now: () => number;
  create: (draft: PrivatePhotoDraft) => Promise<"created" | "exists">;
};

const error = (status: number, reason: string) => ({ status, body: { error: reason } });

export async function handlePrivatePhotoDraft(req: Input, rt: Runtime) {
  if (req.path !== "/draft") return error(404, "Unknown action.");
  if (req.method !== "POST") return error(405, "Use POST.");
  if (!req.verifiedOwner && (!/^[a-f0-9]{64}$/.test(rt.secretHash) ||
      !req.token || !/^[A-Za-z0-9_-]{43,128}$/.test(req.token) ||
      !timingSafeEqual(Buffer.from(sha(req.token), "hex"), Buffer.from(rt.secretHash, "hex")))) {
    return error(401, "Draft access denied.");
  }
  if (Buffer.byteLength(req.raw, "utf8") > PHOTO_MAX_BODY) return error(413, "Image too large.");

  let body: Record<string, unknown>;
  try {
    const raw: unknown = JSON.parse(req.raw);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error();
    body = raw as Record<string, unknown>;
  } catch {
    return error(400, "Invalid request.");
  }
  if (Object.keys(body).some(k => !["id", "caption", "imageBase64", "imageType", "destination"].includes(k))) {
    return error(400, "Unknown draft field.");
  }
  const { id, caption, imageBase64, imageType, destination } = body;
  if (destination !== undefined && destination !== "facebook_draft" && destination !== "facebook_photo") return error(400, "Unknown draft destination.");
  const forApproval = destination === "facebook_draft" || destination === "facebook_photo";
  if (forApproval && typeof caption === "string" && privateReviewPhoto(caption)) {
    return error(400, "Private-review content cannot be forwarded to Facebook.");
  }
  if (typeof id !== "string" || !uuid.test(id)) return error(400, "A draft UUID is required.");
  if (typeof caption !== "string" || !caption.trim() || caption.length > 2200) {
    return error(400, "Invalid caption.");
  }
  if ((imageType !== "image/png" && imageType !== "image/jpeg") || typeof imageBase64 !== "string") {
    return error(400, "Provide a PNG or JPEG up to 512 KiB.");
  }
  const bytes = validatePhoto(imageBase64, imageType);
  if (!bytes) return error(400, "Provide a PNG or JPEG up to 512 KiB.");

  const digest = sha(JSON.stringify(["edtl:private-photo:v1", id, caption, imageType, sha(bytes)]));
  const status = "private_draft" as const;
  if (await rt.create({ id, caption, imageBase64, imageType, digest, status, createdAt: rt.now(), ...(forApproval ? { publicationIntent: "owner_approval" as const } : {}) }) === "exists") {
    return error(409, "This draft ID already exists. Check the dashboard before submitting another draft.");
  }
  return { status: 201, body: { id, digest, status, ...(forApproval ? { publicationIntent: "owner_approval" } : {}) } };
}

export const privateReviewPhoto = (caption: string) =>
  /private review only|private preview|not a live offer|offer not active|diagnostic only|do not publish/i.test(caption);

export function matchesPublicPhotoReview(draft: PrivatePhotoDraft | null | undefined, id: string, digest: string): draft is PrivatePhotoDraft {
  if (!draft || draft.status !== "private_draft" || draft.publicationIntent !== "owner_approval" || draft.id !== id ||
      typeof draft.caption !== "string" || !draft.caption.trim() || draft.caption.length > 2200 ||
      privateReviewPhoto(draft.caption) || draft.digest !== digest) return false;
  const bytes = validatePhoto(draft.imageBase64, draft.imageType);
  return !!bytes && sha(JSON.stringify(["edtl:private-photo:v1", id, draft.caption, draft.imageType, sha(bytes)])) === digest;
}
