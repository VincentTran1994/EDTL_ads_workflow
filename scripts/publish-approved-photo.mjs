#!/usr/bin/env node
// Dispatch one already-approved immutable EDTL photo. Not an approval UI.
import { readFileSync } from "node:fs";
import { createPrivateKey, createPublicKey, sign } from "node:crypto";
const [inputFile] = process.argv.slice(2);
if (!inputFile) throw new Error("Pass one approved JSON record.");
const approval = JSON.parse(readFileSync(inputFile, "utf8"));
if (!process.env.EDTL_CHAT_PHOTO_APPROVAL_KEY_FILE) throw new Error("Set the protected signer key file path.");
const key = createPrivateKey(readFileSync(process.env.EDTL_CHAT_PHOTO_APPROVAL_KEY_FILE));
if (key.asymmetricKeyType !== "ed25519") throw new Error("Expected an Ed25519 key.");
const { verifyChatPhotoApproval } = await import("../functions/src/chat-photo-approval.ts");
const now = Date.now();
const raw = JSON.stringify({ ...approval, version: 1, expiresAt: now + 180_000 });
const signature = sign(null, Buffer.from("EDTL:photo-approval:v1\n"+raw), key).toString("base64url");
const pub = createPublicKey(key).export({format:"der",type:"spki"}).toString("base64url");
if (!verifyChatPhotoApproval(raw,signature,pub,now)) throw new Error("Invalid or incomplete approval record.");
try {
  const r = await fetch("https://us-central1-edtl-ads.cloudfunctions.net/campaignMetaDraft/approved/photo/publish", {
    method:"POST", headers:{"Content-Type":"application/json","X-EDTL-Chat-Photo-Signature":signature},
    redirect:"error", signal:AbortSignal.timeout(100_000), body:raw,
  });
  const body=await r.json();
  console.log(JSON.stringify({http:r.status,status:body.status,postId:body.postId,error:body.error}));
  if (r.status!==200 || body.status!=="published") process.exitCode=1;
} catch {
  console.error("Publish outcome unknown. Check EDTL/Meta for the draft before doing anything else. Do not retry automatically.");
  process.exitCode=1;
}
