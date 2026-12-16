import { createHash, createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const pageId = "1502064836325065";
const routes = Object.freeze({
  photo: "https://us-central1-edtl-ads.cloudfunctions.net/campaignMetaDraft/approved/photo/draft",
  reel: "https://us-central1-edtl-ads.cloudfunctions.net/campaignMetaDraft/approved/reel/draft",
});

async function main() {
  const { values } = parseArgs({ options: { kind: { type: "string" }, id: { type: "string" },
    digest: { type: "string" }, "approval-ref": { type: "string" }, "send": { type: "boolean", default: false } } });
  const { kind, id, digest, "approval-ref": ref } = values;
  if ((kind !== "photo" && kind !== "reel") || !id || !/^[A-Za-z0-9_-]{1,100}$/.test(id) ||
      !digest || !/^[a-f0-9]{64}$/.test(digest) || !ref || !/^[A-Za-z0-9_.:~-]{12,250}$/.test(ref)) {
    throw new Error("An exact kind, ID, digest and verified owner-event reference are required.");
  }
  // The caller is the trusted owner-event verifier. This CLI cannot authenticate chat or transcript text.
  const nonce = createHash("sha256").update("EDTL:verified-owner-ref:v1\n" + ref).digest("hex").slice(0, 32);
  if (!values.send) {
    console.log(JSON.stringify({ mode: "dry_run", kind, id, pageId, sent: false }));
    return;
  }
  const keyFile = process.env.EDTL_CHAT_DRAFT_KEY_FILE;
  if (!keyFile) throw new Error("Draft approval signing key file is not configured.");
  const key = createPrivateKey(readFileSync(keyFile));
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Expected Ed25519 draft approval key.");
  const body = JSON.stringify({ version: 1, kind, id, digest, pageId, nonce, expiresAt: Date.now() + 120_000 });
  const signature = sign(null, Buffer.from("EDTL:meta-draft-approval:v1\n" + body), key).toString("base64url");
  const result = await fetch(routes[kind], { method: "POST", redirect: "error",
    headers: { "Content-Type": "application/json", "X-EDTL-Chat-Draft-Signature": signature },
    body, signal: AbortSignal.timeout(100_000) });
  const outcome = await result.json().catch(() => null);
  const allowed = ["unpublished_post", "unpublished_media", "needs_review", "sending", "facebook_draft", "draft_review"];
  console.log(JSON.stringify({ kind, id, httpStatus: result.status,
    status: allowed.includes(outcome?.status) ? outcome.status : "unconfirmed" }));
  if (!result.ok || !["unpublished_post", "facebook_draft"].includes(outcome?.status)) process.exitCode = 1;
}
main().catch(() => {
  console.error("Draft handoff not confirmed. Check EDTL and Meta before retrying.");
  process.exitCode = 1;
});
