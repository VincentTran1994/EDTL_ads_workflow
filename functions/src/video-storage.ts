import { randomUUID } from "node:crypto";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";

export const MAX_RENDERED_VIDEO = 100 * 1024 * 1024;
const idPattern = /^[A-Za-z0-9_-]{1,100}$/;
const uploadPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const generationPattern = /^[0-9]{1,24}$/;

export function storedObjectName(campaignId: unknown, uploadId: unknown) {
  if (typeof campaignId !== "string" || !idPattern.test(campaignId) ||
      typeof uploadId !== "string" || !uploadPattern.test(uploadId)) throw new Error("Invalid campaign or upload ID");
  return `campaign-videos/${campaignId}/${uploadId}.mp4`;
}

function bucket() {
  const name = process.env.EDTL_RENDERED_VIDEO_BUCKET;
  if (!name) throw new Error("Rendered video storage is not configured");
  return getStorage().bucket(name);
}

export async function resolveStoredVideo(video: {objectName?: string; generation?: string}) {
  const match = /^campaign-videos\/([^/]+)\/([^/]+)\.mp4$/.exec(video.objectName ?? "");
  if (!match || storedObjectName(match[1], match[2]) !== video.objectName ||
      !video.generation || !generationPattern.test(video.generation)) throw new Error("Invalid stored video");
  const [url] = await bucket().file(video.objectName).getSignedUrl({
    version: "v4", action: "read", expires: Date.now() + 20 * 60_000,
    queryParams: { generation: video.generation },
  });
  return url;
}

function eligible(doc: FirebaseFirestore.DocumentSnapshot, assistant: string) {
  return doc.exists && doc.get("source.assistant") === assistant &&
    ["draft", "changes_requested"].includes(doc.get("status")) && (!doc.get("postId") || doc.get("postId") === "gcs-" + doc.get("video.providerVideoId"));
}

export async function beginRenderedUpload(args: Record<string, unknown>, assistant: string) {
  const { campaignId, bytes } = args;
  const uploadId = randomUUID();
  const objectName = storedObjectName(campaignId, uploadId);
  if (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 12 || bytes > MAX_RENDERED_VIDEO)
    throw new Error("Expected an MP4 up to 100 MiB");
  const ref = getFirestore().collection("campaignBriefs").doc(String(campaignId));
  if (!eligible(await ref.get(), assistant)) throw new Error("Campaign unavailable for attachment");
  const ttl = Date.now() + 10 * 60_000;
  const headers = { "content-type": "video/mp4", "content-length": String(bytes), "x-goog-if-generation-match": "0" };
  const [uploadUrl] = await bucket().file(objectName).getSignedUrl({
    version: "v4", action: "write", expires: ttl, contentType: headers["content-type"],
    extensionHeaders: { "content-length": headers["content-length"], "x-goog-if-generation-match": "0" },
  });
  await ref.collection("videoUploads").doc(uploadId).create({ bytes, expiresAt: ttl + 60 * 60_000 });
  return { uploadId, uploadUrl, headers, expiresAt: ttl };
}

export async function attachRenderedVideo(args: Record<string, unknown>, assistant: string) {
  const { campaignId, uploadId, title, caption, script } = args;
  const objectName = storedObjectName(campaignId, uploadId);
  if (typeof title !== "string" || !title.trim() || title.length > 160 ||
      typeof caption !== "string" || !caption.trim() || caption.length > 1000 ||
      typeof script !== "string" || !script.trim() || script.length > 5000) throw new Error("Invalid creative fields");
  const db = getFirestore();
  const ref = db.collection("campaignBriefs").doc(String(campaignId));
  const upload = ref.collection("videoUploads").doc(String(uploadId));
  if (!eligible(await ref.get(), assistant)) throw new Error("Campaign unavailable for attachment");
  const permit = await upload.get();
  if (!permit.exists || permit.get("expiresAt") < Date.now()) throw new Error("Upload permission expired");
  const [meta] = await bucket().file(objectName).getMetadata();
  const generation = String(meta.generation);
  if (!generationPattern.test(generation) || meta.contentType !== "video/mp4" || Number(meta.size) !== permit.get("bytes"))
    throw new Error("Uploaded object does not match the MP4 reservation");
  const [prefix] = await bucket().file(objectName, { generation }).download({ start: 0, end: 11, validation: false });
  if (prefix.length < 12 || prefix.toString("ascii", 4, 8) !== "ftyp") throw new Error("Invalid MP4 header");

  return db.runTransaction(async tx => {
    const brief = await tx.get(ref);
    if (!eligible(brief, assistant)) throw new Error("Campaign unavailable for attachment");
    const existing = brief.get("video");
    if (existing?.providerVideoId === uploadId) {
      if (existing.title !== title || existing.caption !== caption || existing.script !== script)
        throw new Error("Upload was already attached to a different creative revision");
      return { campaignId, providerVideoId: uploadId, status: "ready", replayed: true };
    }
    const livePermit = await tx.get(upload);
    if (!livePermit.exists || livePermit.get("used") || livePermit.get("expiresAt") < Date.now())
      throw new Error("Upload unavailable");
    const now = Date.now();
    const video = { provider: "gcs", providerVideoId: uploadId, objectName, generation, bytes: Number(meta.size), title, caption, script, status: "ready", updatedAt: now };
    if (brief.get("postId")) throw new Error("Remove the previous rendered Reel before changing its media");
    const postId = "gcs-" + uploadId;
    tx.create(db.collection("posts").doc(postId), {
      id: postId, horizon: 30, day: 0, theme: title, hook: "", script, caption,
      briefId: campaignId, platforms: ["facebook"], status: "awaiting_approval", generateVideo: true,
      aiGenerated: true, storedVideo: {objectName, generation},
    });
    tx.update(ref, { video, postId, updatedAt: now, audit: FieldValue.arrayUnion({at: now, actor: assistant, action: "video_attached"}) });
    tx.update(upload, { used: true });
    return { campaignId, providerVideoId: uploadId, status: "ready" };
  });
}

export async function reviewStoredVideo(campaignId: unknown) {
  if (typeof campaignId !== "string" || !idPattern.test(campaignId)) throw new Error("Invalid campaign");
  const brief = await getFirestore().collection("campaignBriefs").doc(campaignId).get();
  const video = brief.get("video");
  if (video?.provider !== "gcs" || video.objectName !== storedObjectName(campaignId, video.providerVideoId))
    throw new Error("No rendered video");
  return resolveStoredVideo(video);
}
