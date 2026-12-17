import { checkMetaIdentity, metaHealthLabels, type MetaHealth } from "../../src/lib/meta-health.ts";
import { verifyDraftApproval } from "./chat-draft-approval.ts";
import { createHash } from "node:crypto";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { reelApprovalText } from "../../src/lib/meta-reel.ts";
import { onRequest } from "firebase-functions/v2/https";
import { defineSecret, defineString } from "firebase-functions/params";
import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { approvedReel, reelId } from "./dashboard-meta-reel.ts";
import { createProviders } from "../../worker/providers.ts";
import type { PlannedPost } from "../../src/lib/types.ts";
import { FieldPath, getFirestore } from "firebase-admin/firestore";
import { FirestoreIntakeStore } from "../../server/intake/firestore-store.ts";
import { handleIntake, INTAKE_PATH, MAX_BODY_BYTES } from "../../server/intake/handler.ts";
import { reviewStoredVideo, resolveStoredVideo } from "./video-storage.ts";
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
  if (path === "/dashboard/rendered-video") {
    const origin = req.get("origin");
    if (origin !== "https://edtl-ads.web.app" && origin !== "https://edtl-ads.firebaseapp.com") { res.sendStatus(403); return; }
    res.set("Access-Control-Allow-Origin", origin).set("Vary", "Origin").set("Access-Control-Allow-Headers", "Authorization, Content-Type").set("Access-Control-Allow-Methods", "POST");
    if (req.method === "OPTIONS") { res.sendStatus(204); return; }
    if (req.method !== "POST" || !req.is("application/json") || (req.rawBody?.length ?? 0) > 1024) { res.sendStatus(400); return; }
    const bearer = /^Bearer ([A-Za-z0-9_.-]{1,8192})$/.exec(req.get("authorization") ?? "")?.[1];
    const user = bearer ? await getAuth().verifyIdToken(bearer).catch(() => null) : null;
    if (!user?.email_verified || user.email !== "trancongvuit@gmail.com") { res.sendStatus(403); return; }
    try { res.json({playbackUrl: await reviewStoredVideo(req.body?.campaignId)}); }
    catch { res.sendStatus(404); }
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
      async getFacebookActivity() {
        const snap = await getFirestore().collection("metaDraftActivity").orderBy("updatedAt", "desc").limit(30)
          .select("kind", "sourceId", "status", "lastVerifiedAt", "syncUnconfirmed", "reactions",
            "reactionsVerifiedAt", "comments", "commentsVerifiedAt").get();
        return snap.docs.map(d => d.data());
      },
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
import { handlePhotoPublish } from "./photo-publish.ts";
import { photoPublishStore } from "./photo-publish-store.ts";
const photoStageToken = defineSecret("SOCIAL_PHOTO_STAGE_TOKEN_HASH");
const photoApprovalKey = defineSecret("SOCIAL_PHOTO_APPROVAL_SIGNING_KEY");
const photoPageToken = defineSecret("SOCIAL_PHOTO_FACEBOOK_PAGE_ACCESS_TOKEN");
const photoPage = defineString("SOCIAL_PHOTO_FACEBOOK_PAGE_ID", { default: "" });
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
    const allowLive = false;
    const result = await handlePhotoPublish({
      raw: req.rawBody?.toString("utf8") ?? "", method: req.method, path: req.path,
      token: req.get("x-edtl-photo-stage-token"), approval: req.get("x-edtl-photo-approval"),
    }, {
      pageId: photoPage.value(), enabled: allowLive, stageHash: photoStageToken.value(),
      approvalKey: photoApprovalKey.value(), now: Date.now, store: photoPublishStore(db),
      publish: async () => { throw new Error("Public photo publishing is disabled."); },
    });
    res.status(result.status).json(result.body);
  } catch {
    // A post may have succeeded if the last write failed. Keep the claim;
    // check the Page manually instead of offering another submit.
    res.status(500).json({ error: "Request could not be confirmed. Check the dashboard before any retry." });
  }
});

import { handleMetaPageDraft, photoDraftBlock, publishVerifiedMetaPhoto, sendUnpublishedMetaPhoto, type MetaPageDraftResult } from "./meta-page-draft.ts";
import { handlePrivatePhotoDraft, matchesPublicPhotoReview } from "./private-photo-draft.ts";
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

import type { PrivatePhotoDraft } from "./private-photo-draft.ts";
const metaPageDraftToken = defineSecret("META_PAGE_DRAFT_ACCESS_TOKEN");
const metaPageDraftApproval = defineSecret("META_PAGE_DRAFT_APPROVAL_KEY");
const metaPageDraftId = defineString("META_PAGE_DRAFT_PAGE_ID", { default: "" });
const metaPageDraftVersion = defineString("META_PAGE_DRAFT_GRAPH_VERSION", { default: "" });
const metaPageDraftEnabled = defineString("META_PAGE_DRAFT_ENABLED", { default: "false" });
const chatDraftPublicKey = defineString("EDTL_CHAT_DRAFT_APPROVAL_PUBLIC_KEY", { default: "" });
const photoDraftPilot = defineString("EDTL_META_PHOTO_DRAFT_PILOT", { default: "false" });
const directMetaPublish = defineString("EDTL_DIRECT_META_PUBLISH_ENABLED", { default: "false" });
/** Verified-owner photo controls and draft-only Reel handoff. */

export const campaignMetaDraft = onRequest({
  region: "us-central1",
  invoker: "public",
  serviceAccount: "campaign-meta-draft-runtime@edtl-ads.iam.gserviceaccount.com",
  secrets: [metaPageDraftToken, metaPageDraftApproval],
  maxInstances: 2,
  timeoutSeconds: 110,
  cors: ["https://edtl-ads.web.app", "https://edtl-ads.firebaseapp.com"],
}, async (req, res) => {
  res.set("Cache-Control", "no-store");
  await runMetaDraft(req, (status, body) => { res.status(status).json(body); });
});

type MetaDraftRequest = { path: string; method: string; rawBody?: Buffer; body?: unknown;
  get(name: string): string | undefined; is(type: string): string | false | null; };
async function runMetaDraft(req: MetaDraftRequest, reply: (status: number, body: unknown) => void) {
  try {
    const db = getFirestore();
    const settingsRef = db.collection("settings").doc("main");
    const stagePhoto = req.path === "/dashboard/photo/draft";
    if (req.path === "/approved/photo/publish" || req.path === "/dashboard/photo/publish") {
      reply(410, { error: "EDTL does not publish public photos. Publish manually in Meta Business Suite." }); return;
    }
    const live = req.path === "/approved/photo/live" || req.path === "/approved/reel/live";
    const chatKind = req.path === "/approved/photo/draft" || req.path === "/approved/photo/live" ? "photo" :
      req.path === "/approved/reel/draft" || req.path === "/approved/reel/live" ? "reel" : undefined;
    const approvePhoto = req.path === "/dashboard/photo" || chatKind === "photo";
    const approveReel = req.path === "/dashboard/reel" || chatKind === "reel";
    if (!stagePhoto && !approvePhoto && !approveReel) { reply(404, { error: "Unknown action." }); return; }
    if (req.method !== "POST") { reply(405, { error: "Use POST." }); return; }
    let ownerUid: string;
    const signed = chatKind && req.is("application/json") ? verifyDraftApproval(
      req.rawBody?.toString("utf8") ?? "", req.get("x-edtl-chat-draft-signature") ?? "",
      chatDraftPublicKey.value(), chatKind, Date.now(), live ? "public" : "draft",
    ) : null;
    if (chatKind) {
      if (!signed) { reply(401, { error: "Signed owner draft approval required." }); return; }
      if (live && directMetaPublish.value() !== "true") { reply(503, { error: "Direct public publishing is disabled." }); return; }
      ownerUid = "verified-chat-owner";
    } else {
      const token = /^Bearer ([A-Za-z0-9_.-]{1,8192})$/.exec(req.get("authorization") ?? "")?.[1];
      if (!token) { reply(401, { error: "Owner sign-in required." }); return; }
      const user = await getAuth().verifyIdToken(token).catch(() => null);
      if (!user?.email_verified || user.email !== "trancongvuit@gmail.com") {
        reply(403, { error: "Owner approval required." }); return;
      }
      ownerUid = user.uid;
    }
    const nonceRef = signed ? db.collection("chatDraftApprovals").doc(signed.nonce) : undefined;
    const recordNonce = { kind: signed?.kind, sourceId: signed?.id, expiresAt: signed?.expiresAt, intent: live ? "public" : "draft" };
    const photoDrafts = db.collection("privatePhotoDrafts");
    if (stagePhoto) {
      if (!req.is("application/json")) { reply(415, { error: "Use JSON." }); return; }
      const result = await handlePrivatePhotoDraft({
        method: req.method, path: "/draft", verifiedOwner: !!ownerUid, raw: req.rawBody?.toString("utf8") ?? "",
      }, {
        secretHash: "", now: Date.now,
        async create(draft) {
          return db.runTransaction(async tx => {
            const ref = photoDrafts.doc(draft.id);
            if ((await tx.get(ref)).exists) return "exists";
            tx.create(ref, { ...draft, stagedBy: ownerUid });
            return "created";
          });
        },
      });
      reply(result.status, result.body);
      return;
    }
    if (approvePhoto) {
      if (!req.is("application/json")) { reply(415, { error: "Use JSON." }); return; }
      const page = metaPageDraftId.value(), version = metaPageDraftVersion.value();
      const block = (settings: FirebaseFirestore.DocumentData | undefined) => photoDraftBlock(
        settings, photoDraftPilot.value() === "true",
      );
      const reason = page !== "1502064836325065" || !/^v\d{1,3}\.\d{1,3}$/.test(version) ?
        "destination" : block((await settingsRef.get()).data());
      if (reason) {
        reply(503, { error: "Photo draft handoff paused before sending.", reason }); return;
      }
      if (live && await recordMetaIdentity(page, version, metaPageDraftToken.value()) !== "healthy") {
        reply(503, { error: "Sevenfold Page credential could not be verified." }); return;
      }
      const transfers = db.collection("privatePhotoMetaTransfers");
      const result = await handleMetaPageDraft({
        path: "/handoff", method: req.method, ownerApproved: !!ownerUid, raw: signed ? JSON.stringify({ id: signed.id, digest: signed.digest }) : req.rawBody?.toString("utf8") ?? "",
      }, {
        pageId: page, approvalKey: "", enabled: true, now: Date.now,
        load: async id => {
          const photo = (await photoDrafts.doc(id).get()).data() as PrivatePhotoDraft | undefined;
          return photo?.publicationIntent === "owner_approval" ? photo : null;
        },
        claim: async (id, digest) => db.runTransaction(async tx => {
          const ref = transfers.doc(id);
          const [prior, saved, settings] = await Promise.all([tx.get(ref), tx.get(photoDrafts.doc(id)), tx.get(settingsRef)]);
          const reused = nonceRef ? (await tx.get(nonceRef)).exists : false;
          if (reused || (signed && signed.expiresAt <= Date.now()) || prior.exists || block(settings.data()) ||
              !matchesPublicPhotoReview(saved.data() as PrivatePhotoDraft | undefined, id, digest)) {
            return { claimed: false as const, existing: { status: "needs_review" as const } };
          }
          if (nonceRef) tx.create(nonceRef, recordNonce);
          tx.create(ref, { id, digest, pageId: page, status: "sending", intent: live ? "public" : "draft", approvedBy: ownerUid, approvedAt: Date.now() });
          return { claimed: true as const };
        }),
        send: async draft => {
          if (block((await settingsRef.get()).data())) throw new Error("Meta handoff paused.");
          const token = metaPageDraftToken.value();
          const staged = await sendUnpublishedMetaPhoto(draft, page, version, token, fetch);
          if (!live) return staged;
          return publishVerifiedMetaPhoto(staged, page, version, token, async ids => {
            await db.runTransaction(async tx => {
              const ref=transfers.doc(draft.id);
              const receipt=await tx.get(ref), settings=await tx.get(settingsRef);
              if (block(settings.data()) || directMetaPublish.value() !== "true" ||
                  receipt.get("status") !== "sending" || receipt.get("intent") !== "public" ||
                  receipt.get("digest") !== signed?.digest) throw new Error("Public photo approval was not confirmed.");
              tx.update(ref,{...ids,publicWriteAttemptedAt:Date.now()});
            });
          }, fetch);
        },
        finish: async (id, result: MetaPageDraftResult) => {
          const now = Date.now(), batch = db.batch();
          batch.update(transfers.doc(id), { ...result, completedAt: now });
          batch.set(metaActivity().doc("photo-" + id), { kind: "photo", sourceId: id, status: result.status === "published" ? "published" : "needs_attention",
            ...(result.postId ? { postId: result.postId } : {}), updatedAt: now, nextCheckAt: result.postId ? now : null });
          await batch.commit();
        },
      });
      reply(result.status, result.body);
      return;
    }
    if (approveReel) {
      const page = metaPageDraftId.value();
      const version = metaPageDraftVersion.value();
      if (metaPageDraftEnabled.value() !== "true" || page !== "1502064836325065" ||
          !/^v\d{1,3}\.\d{1,3}$/.test(version) || (await settingsRef.get()).data()?.killSwitch !== false) {
        reply(503, { error: "Meta draft handoff is disabled." }); return;
      }
      if (!req.rawBody || req.rawBody.length > 2048 || !req.is("application/json")) {
        reply(400, { error: "Invalid approval request." }); return;
      }
      const body: unknown = signed ? { id: signed.id, digest: signed.digest } : req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        reply(400, { error: "Invalid approval request." }); return;
      }
      const approval = body as Record<string, unknown>;
      const { id, digest } = approval;
      if (Object.keys(approval).some(k => k !== "id" && k !== "digest") ||
          typeof id !== "string" || !reelId.test(id) ||
          typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)) {
        reply(400, { error: "Exact Reel approval is required." }); return;
      }
      const ref = db.collection("posts").doc(id);
      const token = metaPageDraftToken.value();
      const snapshot = (await ref.get()).data() as PlannedPost | undefined;
      if (!approvedReel(snapshot, id, digest) || (live && /diagnostic only|do not publish|draft test/i.test(snapshot!.theme + " " + snapshot!.caption))) {
        reply(409, { error: "Reel has changed or was already submitted." }); return;
      }
      const health = await recordMetaIdentity(page, version, token);
      if (health !== "healthy") { reply(503, { error: metaHealthLabels[health] }); return; }
      const post = await db.runTransaction(async tx => {
        const current = (await tx.get(ref)).data() as PlannedPost | undefined;
        const reused = nonceRef ? (await tx.get(nonceRef)).exists : false;
        if (reused || (signed && signed.expiresAt <= Date.now()) ||
            (await tx.get(settingsRef)).data()?.killSwitch !== false || !approvedReel(current, id, digest) || !current) return null;
        if (nonceRef) tx.create(nonceRef, recordNonce);
        if (live && /diagnostic only|do not publish|draft test/i.test(current.theme + " " + current.caption)) return null;
        tx.update(ref, { status: "facebook_drafting", metaDraftDigest: digest });
        return current;
      });
      if (!post) { reply(409, { error: "Reel has changed or was already submitted." }); return; }
      let videoId: string | undefined;
      let status: "facebook_draft" | "draft_review" | "posted" = "draft_review";
      let postId: string | undefined;
      let publishAccepted = false;
      try {
        const facebook = createProviders({ NODE_ENV: "production", FACEBOOK_DRAFT_ENABLED: "true", FACEBOOK_PAGE_ID: page,
          FACEBOOK_GRAPH_VERSION: version, FACEBOOK_PAGE_ACCESS_TOKEN: token,
          FACEBOOK_PUBLIC_REEL_ENABLED: live ? "true" : "false" }, null).facebook!;
        const videoUrl = post.storedVideo ? await resolveStoredVideo(post.storedVideo) : post.videoUrl;
        if (!videoUrl) throw new Error("Missing Reel media");
        const started = await facebook.start();
        if (!/^\d{5,32}$/.test(started.id)) throw new Error();
        videoId = started.id;
        if ((await settingsRef.get()).data()?.killSwitch !== false) throw new Error();
        if (live) {
          if (!facebook.publish || directMetaPublish.value() !== "true") throw new Error("Public Reel is disabled.");
          await db.runTransaction(async tx => {
            const current=await tx.get(ref), settings=await tx.get(settingsRef);
            if(settings.get("killSwitch")!==false || current.get("status")!=="facebook_drafting" ||
               current.get("metaDraftDigest")!==digest) throw new Error("Public Reel approval was not confirmed.");
            tx.update(ref,{facebookVideoId:videoId,publicWriteAttemptedAt:Date.now()});
          });
          const accepted = await facebook.publish(videoId, started.uploadUrl, videoUrl, post.theme, post.caption, post.aiGenerated === true);
          publishAccepted = true;
          const returnedPost = accepted.postId && /^\d{5,32}$/.test(accepted.postId) ? page+"_"+accepted.postId : accepted.postId;
          if (returnedPost && /^1502064836325065_\d{5,32}$/.test(returnedPost)) {
            postId=returnedPost;
            await ref.update({facebookPublicPostId:postId});
            const verify=await fetch("https://graph.facebook.com/"+version+"/"+postId+"?fields=id,is_published",{
              headers:{Authorization:"Bearer "+token},redirect:"error",signal:AbortSignal.timeout(6000),
            });
            const checked=await verify.json();
            if(verify.ok&&checked.id===postId&&checked.is_published===true) status="posted";
          }
        } else {
          await facebook.draft(videoId, started.uploadUrl, videoUrl, post.theme, post.caption, post.aiGenerated === true);
          status = "facebook_draft";
        }
      } catch { /* An uncertain attempt must be checked in Meta, not automatically retried. */ }
      await db.runTransaction(async tx => {
        const current = (await tx.get(ref)).data();
        if (current?.status === "facebook_drafting" && current?.metaDraftDigest === digest) {
          tx.update(ref, { status, ...(videoId ? { facebookVideoId: videoId } : {}) });
        }
      });
      const now = Date.now();
      await metaActivity().doc("reel-" + id).set({ kind: "reel", sourceId: id,
        status: status === "posted" ? "published" : status === "facebook_draft" ? "pending_review" : "needs_attention",
        ...(videoId ? { videoId } : {}), updatedAt: now, nextCheckAt: videoId ? now : null });
      reply(200, { status: live ? (status === "posted" ? "published" : publishAccepted ? "publish_accepted_unverified" : "needs_review") : status,
        ...(videoId ? { videoId } : {}), ...(postId ? { postId } : {}) });
      return;
    }
  } catch {
    reply(500, { error: "Meta draft handoff could not be confirmed. Check Meta before retrying." });
  }
}

const metaDraftAuto = defineString("META_PAGE_DRAFT_AUTO_ENABLED", { default: "false" });
const metaActivity = () => getFirestore().collection("metaDraftActivity");
async function recordMetaIdentity(page: string, version: string, token: string): Promise<MetaHealth> {
  const credentialHealth = await checkMetaIdentity(page, version, token);
  await metaActivity().doc("connection").set({ kind: "connection", sourceId: "sevenfold",
    credentialHealth, updatedAt: Date.now() });
  return credentialHealth;
}
const validMetaId = (value: unknown): value is string => typeof value === "string" && /^\d{5,32}$/.test(value);

export const campaignMetaDraftSync = onSchedule({
  schedule: "every 15 minutes",
  region: "us-central1",
  serviceAccount: "campaign-meta-draft-runtime@edtl-ads.iam.gserviceaccount.com",
  secrets: [metaPageDraftToken, metaPageDraftApproval],
  maxInstances: 1,
  timeoutSeconds: 300,
  retryCount: 0,
}, async () => {
  const page = metaPageDraftId.value(), version = metaPageDraftVersion.value();
  if (metaDraftAuto.value() !== "true" || metaPageDraftEnabled.value() !== "true" ||
      page !== "1502064836325065" || !/^v\d{1,3}\.\d{1,3}$/.test(version)) return;
  const db = getFirestore();
  const graph = async (path: string) => {
    const response = await fetch("https://graph.facebook.com/" + version + "/" + path, {
      headers: { Authorization: "Bearer " + metaPageDraftToken.value() },
      redirect: "error", signal: AbortSignal.timeout(6500),
    });
    if (!response.ok) throw new Error("Meta read not available.");
    return await response.json();
  };
  if (await recordMetaIdentity(page, version, metaPageDraftToken.value()) !== "healthy") return;
  const pendingReads = await metaActivity().where("nextCheckAt", ">", 0).where("nextCheckAt", "<=", Date.now())
    .orderBy("nextCheckAt").limit(6).get();
  const reelList = pendingReads.docs.some(d => validMetaId(d.data().videoId))
    ? await graph(page + "/video_reels?fields=id,permalink_url&limit=50").catch(() => null) : null;
  for (const item of pendingReads.docs) {
    const data = item.data(), now = Date.now();
    const refresh: Record<string, unknown> = { nextCheckAt: now + 60 * 60_000, lastSyncAttemptAt: now };
    try {
      if (typeof data.postId === "string" && data.postId.startsWith(page + "_") &&
          validMetaId(data.postId.slice(page.length + 1))) {
        const post = await graph(data.postId + "?fields=id,is_published");
        if (post.id !== data.postId || typeof post.is_published !== "boolean") throw new Error("Status not confirmed.");
        refresh.status = post.is_published ? "published" : "pending_review";
        refresh.lastVerifiedAt = now;
        if (post.is_published) {
          const insights = await graph(data.postId + "?fields=reactions.limit(0).summary(true),comments.limit(0).summary(true)").catch(() => null);
          for (const field of ["reactions", "comments"]) {
            const count = insights?.[field]?.summary?.total_count;
            if (Number.isSafeInteger(count) && count >= 0) {
              refresh[field] = count;
              refresh[field + "VerifiedAt"] = now;
            }
          }
        }
      } else if (validMetaId(data.videoId)) {
        const reel = Array.isArray(reelList?.data) ? reelList.data.find((e: { id?: string }) => e.id === data.videoId) : null;
        if (!reel) throw new Error("Not confirmed in Meta's recent published Reels.");
        refresh.status = "published";
        refresh.lastVerifiedAt = now;
      } else {
        refresh.nextCheckAt = null;
      }
    } catch { refresh.syncUnconfirmed = true; }
    if (refresh.lastVerifiedAt) refresh.syncUnconfirmed = false;
    if (refresh.status && refresh.status !== data.status) refresh.updatedAt = now;
    await item.ref.update(refresh);
  }
});
