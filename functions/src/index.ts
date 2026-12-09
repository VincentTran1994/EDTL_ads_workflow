import { onRequest } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { FirestoreIntakeStore } from "../../server/intake/firestore-store.ts";
import { handleIntake, INTAKE_PATH, MAX_BODY_BYTES } from "../../server/intake/handler.ts";
import { handleCampaignMcp } from "./mcp.ts";

const intakeTokenHashes = defineSecret("INTAKE_TOKEN_HASHES");
if (!getApps().length) initializeApp({ storageBucket: "edtl-ads.firebasestorage.app" });

/** Public HTTPS transport; the handler requires a per-assistant action token. */
export const campaignIntake = onRequest({
  region: "us-central1",
  invoker: "public",
  secrets: [intakeTokenHashes],
  maxInstances: 3,
  timeoutSeconds: 180,
  cors: false,
}, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const path = req.path === INTAKE_PATH ? req.path : req.path.replace(/^\/campaignIntake/, "");
  if (req.method === "GET" && path === "/healthz") {
    res.status(200).json({ ok: true });
    return;
  }
  const raw = req.rawBody?.toString("utf8") ?? "";
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    res.status(413).json({ error: { code: "payload_too_large", message: "Body too large" } });
    return;
  }
  let tokens: Record<string, string> = {};
  try {
    const parsed: unknown = JSON.parse(intakeTokenHashes.value());
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      tokens = Object.fromEntries(Object.entries(parsed).filter(([name, hash]) =>
        /^[a-z][a-z0-9_-]{0,31}$/.test(name) && typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash)));
    }
  } catch {
    res.status(503).json({ error: { code: "intake_not_configured", message: "Intake token configuration is invalid" } });
    return;
  }
  try {
    const headers: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(req.headers)) headers[key] = Array.isArray(value) ? value[0] : value;
    if (path === "/mcp") {
      const reply = await handleCampaignMcp(req.method, headers, raw, tokens, new FirestoreIntakeStore(getFirestore()));
      res.status(reply.status).json(reply.body);
      return;
    }
    const response = await handleIntake({ method: req.method, path, headers, body: raw }, {
      store: new FirestoreIntakeStore(getFirestore()), tokens,
    });
    res.status(response.status).json(response.body);
  } catch (error) {
    console.error("Campaign intake failed", error instanceof Error ? error.message : "unknown error");
    res.status(500).json({ error: { code: "internal_error", message: "Internal error" } });
  }
});

/** Owner-only signed preview. No public bucket access or Facebook side effects. */
export const campaignVideoPreview = onRequest({
  region: "us-central1", invoker: "public", cors: ["https://edtl-ads.web.app", "https://edtl-ads.firebaseapp.com"], maxInstances: 3,
}, async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    if (req.method !== "POST") { res.sendStatus(405); return; }
    const token = /^Bearer (.+)$/.exec(req.headers.authorization || "")?.[1];
    if (!token) { res.sendStatus(401); return; }
    const {getAuth} = await import("firebase-admin/auth");
    const owner = await getAuth().verifyIdToken(token);
    if (owner.email !== "trancongvuit@gmail.com" || !owner.email_verified) { res.sendStatus(403); return; }
    const {campaignId, providerVideoId} = req.body || {};
    if (![campaignId, providerVideoId].every(v => typeof v === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(v))) { res.sendStatus(400); return; }
    const asset = await getFirestore().collection("campaignBriefs").doc(campaignId).collection("videos").doc(providerVideoId).get();
    const path = `campaign-videos/${campaignId}/${providerVideoId}.mp4`;
    if (asset.get("status") !== "ready" || asset.get("storagePath") !== path) { res.sendStatus(404); return; }
    const {getStorage} = await import("firebase-admin/storage");
    const [url] = await getStorage().bucket().file(path).getSignedUrl({version:"v4", action:"read", expires:Date.now()+15*60*1000});
    res.json({url});
  } catch { res.sendStatus(403); }
});
