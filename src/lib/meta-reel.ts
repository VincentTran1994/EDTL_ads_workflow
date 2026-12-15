// Canonical approval snapshot. Both browser and server use these exact fields.
export type ReelSnapshot = { id: string; theme: string; caption: string; videoUrl?: string; aiGenerated?: boolean };
export function reelApprovalText(p: ReelSnapshot) {
  return JSON.stringify(["edtl:unpublished-reel:v1", p.id, p.theme, p.caption, p.videoUrl ?? "", p.aiGenerated === true]);
}
export function validReelVideoUrl(value: string) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password && !u.port &&
      ["heygen-resources-prod.s3.amazonaws.com", "files.heygen.ai", "resource.heygen.ai"].includes(u.hostname);
  } catch { return false; }
}
