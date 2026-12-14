import { onRequest } from "firebase-functions/v2/https";
import { defineSecret, defineString } from "firebase-functions/params";
import { getApps, initializeApp } from "firebase-admin/app";
import { FieldPath, getFirestore } from "firebase-admin/firestore";
import { FirestoreIntakeStore } from "../../server/intake/firestore-store.ts";
import { handleIntake, INTAKE_PATH, MAX_BODY_BYTES } from "../../server/intake/handler.ts";
import { handleCampaignMcp } from "./mcp.ts";

import { handleCampaignRead } from "./campaign-read.ts";

const campaignReadTokenHash = defineSecret("CAMPAIGN_READ_TOKEN_HASH");
const campaignReadServiceAccount = defineString("CAMPAIGN_READ_SERVICE_ACCOUNT");

const intakeTokenHashes = defineSecret("INTAKE_TOKEN_HASHES");
if (!getApps().length) initializeApp();

/** Public HTTPS transport; the handler requires a per-assistant action token. */
export const campaignIntake = onRequest({
  region: "us-central1",
  invoker: "public",
  secrets: [intakeTokenHashes],
  maxInstances: 3,
  timeoutSeconds: 30,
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


// Separate deployment, credential and read-only runtime identity. No dashboard session.
export const campaignRead = onRequest({
  region: "us-central1",
  invoker: "public",
  serviceAccount: campaignReadServiceAccount,
  secrets: [campaignReadTokenHash],
  maxInstances: 2,
  timeoutSeconds: 15,
  cors: false,
}, async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (req.path !== "/" && req.path !== "/mcp") {
    res.status(404).end();
    return;
  }
  const campaigns = () => getFirestore().collection("campaignBriefs");
  const outcome = await handleCampaignRead(req.method, req.get("x-edtl-read-token"),
    req.rawBody?.toString("utf8") ?? "", campaignReadTokenHash.value(), {
      async countDrafts() {
        return (await campaigns().where("status", "==", "draft").count().get()).data().count;
      },
      async getStatus(id) {
        const snap = await campaigns().where(FieldPath.documentId(), "==", id)
          .select("status", "approvals.campaign", "updatedAt", "brief.audience", "brief.objective", "brief.products",
            "brief.campaignDate", "brief.cta.type", "brief.geo.region", "brief.geo.zip",
            "brief.geo.radiusMiles", "brief.geo.venueTypes").limit(1).get();
        return snap.docs[0]?.data() ?? null;
      },
    });
  if (outcome.body === null) res.status(outcome.status).end();
  else res.status(outcome.status).json(outcome.body);
});
