export function validatePlaybackUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 8192 || /\s/.test(value)) throw new Error("Invalid playback URL");
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("Invalid playback URL"); }
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !["resource.heygen.ai", "files2.heygen.ai", "files.heygen.ai", "heygen-resources-prod.s3.amazonaws.com"].includes(url.hostname))
    throw new Error("Unsupported HeyGen playback host");
  return value;
}
