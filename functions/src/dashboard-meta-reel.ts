import { createHash } from "node:crypto";
import { reelApprovalText, validReelVideoUrl } from "../../src/lib/meta-reel.ts";
import type { PlannedPost } from "../../src/lib/types.ts";

export const reelId = /^[A-Za-z0-9_-]{1,100}$/;
export function approvedReel(post: PlannedPost | undefined, id: string, digest: string) {
  return !!post && post.id === id && post.generateVideo === true &&
    post.status === "awaiting_approval" && post.platforms?.includes("facebook") &&
    typeof post.theme === "string" && post.theme.trim().length > 0 && post.theme.length <= 160 &&
    typeof post.caption === "string" && post.caption.trim().length > 0 && post.caption.length <= 1000 &&
    !/private review only|not a live offer|offer not active/i.test(post.caption) &&
    typeof post.videoUrl === "string" && post.videoUrl.length <= 8192 && validReelVideoUrl(post.videoUrl) &&
    createHash("sha256").update(reelApprovalText(post)).digest("hex") === digest;
}
