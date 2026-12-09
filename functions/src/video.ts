import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { validatePlaybackUrl } from "../../src/lib/playback.ts";

export async function attachCampaignVideo(args: Record<string, unknown>, assistant: string) {
  const { campaignId, providerVideoId, title, caption, script } = args;
  if (typeof campaignId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(campaignId) ||
      typeof providerVideoId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(providerVideoId) ||
      typeof title !== "string" || !title.trim() || title.length > 200 ||
      typeof caption !== "string" || !caption.trim() || caption.length > 3000 ||
      typeof script !== "string" || !script.trim() || script.length > 5000)
    throw new Error("Invalid campaign, video ID or creative fields");
  // Accept the prior sourceUrl field for compatibility with installed plugin v0.3.
  const playbackUrl = validatePlaybackUrl(args.playbackUrl ?? args.sourceUrl);
  const db = getFirestore();
  const ref = db.collection("campaignBriefs").doc(campaignId);
  return db.runTransaction(async tx => {
    const brief = await tx.get(ref);
    if (!brief.exists || brief.get("source.assistant") !== assistant ||
        !["draft", "changes_requested", "accepted"].includes(brief.get("status")) || brief.get("postId"))
      throw new Error("Campaign unavailable for attachment");
    const previous = brief.get("video");
    if (brief.get("status") === "accepted" && previous && previous.providerVideoId !== providerVideoId)
      throw new Error("Request changes before replacing an accepted video");
    if (previous?.providerVideoId === providerVideoId && previous.playbackUrl === playbackUrl &&
        previous.title === title && previous.caption === caption && previous.script === script)
      return { campaignId, providerVideoId, status: "ready", replayed: true };
    const now = Date.now();
    const video = { provider: "heygen", providerVideoId, playbackUrl, title, caption, script, status: "ready", updatedAt: now };
    tx.update(ref, { video, updatedAt: now, audit: FieldValue.arrayUnion({at: now, actor: assistant, action: "video_attached"}) });
    return { campaignId, providerVideoId, status: "ready" };
  });
}
