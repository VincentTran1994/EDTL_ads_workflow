import { test } from "node:test";
import assert from "node:assert/strict";
import { validatePlaybackUrl } from "./playback.ts";

test("preserves the exact signed HeyGen playback URL", () => {
  const url = "https://files2.heygen.ai/video.mp4?token=a%2Fb&expires=123";
  assert.equal(validatePlaybackUrl(url), url);
  const s3Url = "https://heygen-resources-prod.s3.amazonaws.com/video.mp4?X-Amz-Signature=a%2Fb&X-Amz-Expires=3600";
  assert.equal(validatePlaybackUrl(s3Url), s3Url);
});
test("rejects non-HTTPS, credentials, untrusted hosts, malformed URLs and nonstrings", () => {
  for (const url of ["http://files2.heygen.ai/v.mp4", "https://files2.heygen.ai.evil.example/v.mp4", "https://heygen-resources-prod.s3.amazonaws.com.evil.example/v.mp4", "http://heygen-resources-prod.s3.amazonaws.com/v.mp4", "https://user:pass@heygen-resources-prod.s3.amazonaws.com/v.mp4", "https://heygen-resources-prod.s3.amazonaws.com:8443/v.mp4", "https://user:pass@files2.heygen.ai/v.mp4", "https://files2.heygen.ai:8443/v.mp4", "javascript:alert(1)", "https://127.0.0.1/v.mp4", "bad", null, "https://files2.heygen.ai/v .mp4"]) {
    assert.throws(() => validatePlaybackUrl(url));
  }
});
