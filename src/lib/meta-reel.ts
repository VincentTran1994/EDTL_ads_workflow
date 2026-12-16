// Canonical approval snapshot. Both browser and server use these exact fields.
export type ReelSnapshot = { id: string; theme: string; caption: string; videoUrl?: string; storedVideo?: {objectName:string; generation:string}; aiGenerated?: boolean };
export function reelApprovalText(p: ReelSnapshot) {
  if (p.storedVideo) return JSON.stringify(["edtl:unpublished-reel:gcs:v1", p.id, p.theme, p.caption, p.storedVideo.objectName, p.storedVideo.generation, p.aiGenerated === true]);
  return JSON.stringify(["edtl:unpublished-reel:v1", p.id, p.theme, p.caption, p.videoUrl ?? "", p.aiGenerated === true]);
}
export function validReelVideoUrl(value: string) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password && !u.port &&
      ["heygen-resources-prod.s3.amazonaws.com", "files.heygen.ai", "resource.heygen.ai"].includes(u.hostname);
  } catch { return false; }
}

export function hasReelVideo(post: ReelSnapshot) {
  if (post.storedVideo) return /^campaign-videos\/[a-zA-Z0-9_-]{1,100}\/[0-9a-f-]{36}\.mp4$/.test(post.storedVideo.objectName) &&
    /^[0-9]{1,24}$/.test(post.storedVideo.generation);
  return typeof post.videoUrl === "string" && post.videoUrl.length <= 8192 && validReelVideoUrl(post.videoUrl);
}
