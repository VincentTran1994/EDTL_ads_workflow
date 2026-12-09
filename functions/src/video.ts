import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const MAX = 100 * 1024 * 1024;
export function validateVideoUrl(value: unknown): URL {
  if (typeof value !== "string" || value.length > 8192) throw new Error("Invalid video URL");
  const u = new URL(value);
  // Fixed provider CDN hosts only. Do not accept arbitrary cloud storage or redirects.
  if (u.protocol !== "https:" || u.username || u.password || u.port || !["resource.heygen.ai", "files2.heygen.ai", "files.heygen.ai"].includes(u.hostname))
    throw new Error("Unsupported HeyGen download host");
  return u;
}

export async function attachCampaignVideo(args: Record<string, unknown>, assistant: string) {
  const { campaignId, providerVideoId, sourceUrl, title, caption, script } = args;
  if (typeof campaignId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(campaignId) ||
      typeof providerVideoId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(providerVideoId) ||
      typeof title !== "string" || !title.trim() || title.length > 200 ||
      typeof caption !== "string" || !caption.trim() || caption.length > 3000 ||
      typeof script !== "string" || !script.trim() || script.length > 5000)
    throw new Error("Invalid campaign, video ID or creative fields");
  const url = validateVideoUrl(sourceUrl);
  const db = getFirestore();
  const ref = db.collection("campaignBriefs").doc(campaignId);
  const asset = ref.collection("videos").doc(providerVideoId);
  const storagePath = `campaign-videos/${campaignId}/${providerVideoId}.mp4`;
  const start = await db.runTransaction(async tx => {
    const [brief, existing] = await Promise.all([tx.get(ref), tx.get(asset)]);
    if (!brief.exists || brief.get("source.assistant") !== assistant || !["draft","changes_requested"].includes(brief.get("status")))
      throw new Error("Campaign unavailable for attachment");
    if (existing.get("status") === "ready") return "ready";
    if (existing.get("status") === "importing" && Date.now() - Number(existing.get("updatedAt")) < 300000)
      throw new Error("Import already running");
    tx.set(asset, { status: "importing", updatedAt: Date.now(), provider: "heygen", providerVideoId });
    return "importing";
  });
  if (start === "ready") return { campaignId, providerVideoId, status: "ready", replayed: true };
  const file = getStorage().bucket().file(storagePath);
  try {
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(100000) });
    const length = Number(response.headers.get("content-length") || 0);
    const mime = response.headers.get("content-type")?.split(";")[0];
    if (!response.ok || !response.body || length > MAX || !["video/mp4","application/octet-stream"].includes(mime || ""))
      throw new Error("Invalid or oversized video response");
    let bytes = 0, header = Buffer.alloc(0), checked = false;
    const limit = new Transform({ transform(chunk: Buffer, _encoding, cb) {
      bytes += chunk.length;
      if (bytes > MAX) return cb(new Error("Video exceeds limit"));
      if (!checked) {
        header = Buffer.concat([header, chunk]);
        if (header.length < 12) return cb();
        if (header.toString("ascii", 4, 8) !== "ftyp") return cb(new Error("Not an MP4"));
        checked = true; cb(null, header); header = Buffer.alloc(0);
      } else cb(null, chunk);
    }});
    await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), limit, file.createWriteStream({ resumable: false, metadata: { contentType: "video/mp4", cacheControl: "private, no-store" } }));
    if (!checked) throw new Error("Empty video");
    await db.runTransaction(async tx => {
      const brief = await tx.get(ref);
      if (!["draft","changes_requested"].includes(brief.get("status"))) throw new Error("Campaign changed during import");
      const video = { provider: "heygen", providerVideoId, storagePath, bytes, title, caption, script, status: "ready", updatedAt: Date.now() };
      tx.set(asset, video);
      tx.update(ref, { video, updatedAt: Date.now(), audit: FieldValue.arrayUnion({at: Date.now(), actor: assistant, action: "video_attached"}) });
    });
    return { campaignId, providerVideoId, status: "ready", bytes };
  } catch {
    await file.delete({ignoreNotFound: true}).catch(() => {});
    await asset.set({status:"failed", updatedAt:Date.now()}, {merge:true});
    throw new Error("Video import failed; verify the direct MP4 URL and retry");
  }
}
