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

// Separate credentials and transport. Never expose the Page credential to
// either campaign intake, reads, or browser code. Default deployment is off.
import { handlePhotoPublish, postFacebookPhoto } from "./photo-publish.ts";
import { photoPublishStore } from "./photo-publish-store.ts";
const photoStageToken = defineSecret("SOCIAL_PHOTO_STAGE_TOKEN_HASH");
const photoApprovalKey = defineSecret("SOCIAL_PHOTO_APPROVAL_SIGNING_KEY");
const photoPageToken = defineSecret("SOCIAL_PHOTO_FACEBOOK_PAGE_ACCESS_TOKEN");
const photoPage = defineString("SOCIAL_PHOTO_FACEBOOK_PAGE_ID", { default: "" });
const photoVersion = defineString("SOCIAL_PHOTO_FACEBOOK_GRAPH_VERSION", { default: "" });
const photoLive = defineString("SOCIAL_PHOTO_LIVE_ENABLED", { default: "false" });
const photoRuntime = defineString("SOCIAL_PHOTO_RUNTIME_ACCOUNT");
export const campaignPhoto = onRequest({
  region: "us-central1",
  invoker: "public",
  serviceAccount: photoRuntime,
  secrets: [photoStageToken, photoApprovalKey, photoPageToken],
  maxInstances: 2,
  timeoutSeconds: 25,
  cors: false,
}, async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const db = getFirestore();
    // Stage and preview remain available with live publishing off.
    const allowLive = req.path === "/publish" && photoLive.value() === "true"
      && (await db.collection("settings").doc("main").get()).data()?.killSwitch === false;
    const result = await handlePhotoPublish({
      raw: req.rawBody?.toString("utf8") ?? "", method: req.method, path: req.path,
      token: req.get("x-edtl-photo-stage-token"), approval: req.get("x-edtl-photo-approval"),
    }, {
      pageId: photoPage.value(), enabled: allowLive, stageHash: photoStageToken.value(),
      approvalKey: photoApprovalKey.value(), now: Date.now, store: photoPublishStore(db),
      publish: (draft) => postFacebookPhoto(draft, photoPageToken.value(), photoVersion.value()),
    });
    res.status(result.status).json(result.body);
  } catch {
    // A post may have succeeded if the last write failed. Keep the claim;
    // check the Page manually instead of offering another submit.
    res.status(500).json({ error: "Request could not be confirmed. Check the dashboard before any retry." });
  }
});

import { handlePrivatePhotoDraft } from "./private-photo-draft.ts";
const privatePhotoDraftHash = defineSecret("PRIVATE_PHOTO_DRAFT_TOKEN_HASH");
/** A separate endpoint with no Page token, publish action, or approval signer. */
export const campaignPhotoDraft = onRequest({
  region: "us-central1",
  invoker: "public",
  serviceAccount: "campaign-photo-draft-runtime@edtl-ads.iam.gserviceaccount.com",
  secrets: [privatePhotoDraftHash],
  maxInstances: 2,
  timeoutSeconds: 15,
  cors: false,
}, async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const result = await handlePrivatePhotoDraft({
      method: req.method,
      path: req.path,
      raw: req.rawBody?.toString("utf8") ?? "",
      token: req.get("x-edtl-private-photo-draft-token"),
    }, {
      secretHash: privatePhotoDraftHash.value(),
      now: Date.now,
      async create(draft) {
        try {
          await getFirestore().collection("privatePhotoDrafts").doc(draft.id).create(draft);
          return "created";
        } catch (err) {
          if ((err as { code?: unknown })?.code === 6) return "exists";
          throw err;
        }
      },
    });
    res.status(result.status).json(result.body);
  } catch {
    res.status(500).json({ error: "Draft could not be confirmed. Check the dashboard before retrying." });
  }
});

import { handleMetaPageDraft, sendUnpublishedMetaPhoto, type MetaPageDraftResult } from "./meta-page-draft.ts";
import type { PrivatePhotoDraft } from "./private-photo-draft.ts";
const metaPageDraftToken = defineSecret("META_PAGE_DRAFT_ACCESS_TOKEN");
const metaPageDraftApproval = defineSecret("META_PAGE_DRAFT_APPROVAL_KEY");
const metaPageDraftId = defineString("META_PAGE_DRAFT_PAGE_ID", { default: "" });
const metaPageDraftVersion = defineString("META_PAGE_DRAFT_GRAPH_VERSION", { default: "" });
const metaPageDraftEnabled = defineString("META_PAGE_DRAFT_ENABLED", { default: "false" });
/** Unpublished-only handoff; separate from both private staging and public publishing. */
export const campaignMetaDraft = onRequest({
  region: "us-central1",
  invoker: "public",
  serviceAccount: "campaign-meta-draft-runtime@edtl-ads.iam.gserviceaccount.com",
  secrets: [metaPageDraftToken, metaPageDraftApproval],
  maxInstances: 2,
  timeoutSeconds: 35,
  cors: false,
}, async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const db = getFirestore();
    const transfers = db.collection("privatePhotoMetaTransfers");
    const enabled = metaPageDraftEnabled.value() === "true" &&
      (await db.collection("settings").doc("main").get()).data()?.killSwitch === false;
    const result = await handleMetaPageDraft({
      method: req.method, path: req.path, raw: req.rawBody?.toString("utf8") ?? "",
      approval: req.get("x-edtl-meta-draft-approval"),
    }, {
      pageId: metaPageDraftId.value(),
      enabled,
      approvalKey: metaPageDraftApproval.value(),
      now: Date.now,
      async load(id) {
        return (await db.collection("privatePhotoDrafts").doc(id).get()).data() as PrivatePhotoDraft | undefined ?? null;
      },
      claim(id, digest) {
        return db.runTransaction(async tx => {
          const ref = transfers.doc(id);
          const previous = (await tx.get(ref)).data() as ({ status: "sending" } | MetaPageDraftResult) | undefined;
          if (previous) {
            const existing = {
              status: previous.status,
              ...("mediaId" in previous && previous.mediaId ? { mediaId: previous.mediaId } : {}),
              ...("postId" in previous && previous.postId ? { postId: previous.postId } : {}),
            } as { status: "sending" } | MetaPageDraftResult;
            return { claimed: false as const, existing };
          }
          if ((await tx.get(db.collection("settings").doc("main"))).data()?.killSwitch !== false) {
            throw new Error("The kill switch is engaged.");
          }
          tx.create(ref, { id, digest, status: "sending", startedAt: Date.now() });
          return { claimed: true as const };
        });
      },
      async finish(id, details) {
        await transfers.doc(id).update({ ...details, completedAt: Date.now() });
      },
      send: draft => sendUnpublishedMetaPhoto(draft, metaPageDraftId.value(),
        metaPageDraftVersion.value(), metaPageDraftToken.value()),
    });
    res.status(result.status).json(result.body);
  } catch {
    res.status(500).json({ error: "Meta draft handoff could not be confirmed. Check Meta before retrying." });
  }
});
