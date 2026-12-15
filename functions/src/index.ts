import { createHash } from "node:crypto";
import { verifyChatPhotoApproval, verifyApprovedOffer, type ChatPhotoApproval } from "./chat-photo-approval.ts";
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

import { approveDashboardPhoto } from "./dashboard-photo-approval.ts";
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
const dashboardPhotoPublishEnabled = defineString("EDTL_DASHBOARD_PHOTO_PUBLISH_ENABLED", { default: "false" });
/** Verified-owner photo controls and draft-only Reel handoff. */
const chatPhotoApprovalPublicKey = defineString("EDTL_CHAT_PHOTO_APPROVAL_PUBLIC_KEY", { default: "" });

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
async function runMetaDraft(req: MetaDraftRequest, reply: (status: number, body: unknown) => void, trustedQueue = false) {
  try {
    const db = getFirestore();
    const settingsRef = db.collection("settings").doc("main");
    const stagePhoto = req.path === "/dashboard/photo/draft";
    const chatPhoto = req.path === "/approved/photo/publish";
    const approvePhoto = req.path === "/dashboard/photo/publish" || chatPhoto;
    const browserRoute = stagePhoto || approvePhoto || req.path === "/dashboard/reel";
    if (!browserRoute) { reply(404, { error: "Unknown action." }); return; }
    if (trustedQueue && req.path !== "/dashboard/reel") { reply(403, { error: "Photos require dashboard approval." }); return; }
    let ownerUid: string | undefined;
    let chatApproval: ChatPhotoApproval | null = null;
    if (chatPhoto) {
      if (req.method !== "POST") { reply(405, { error: "Use POST." }); return; }
      if (!req.is("application/json")) { reply(415, { error: "Use JSON." }); return; }
      chatApproval = verifyChatPhotoApproval(req.rawBody?.toString("utf8") ?? "", req.get("x-edtl-chat-photo-signature") ?? "", chatPhotoApprovalPublicKey.value(), Date.now());
      if (!chatApproval) { reply(401, { error: "A signed owner chat approval is required." }); return; }
      ownerUid = "edtl-owner-approved-chat";
    } else if (browserRoute && !trustedQueue) {
      if (req.method !== "POST") { reply(405, { error: "Use POST." }); return; }
      const token = /^Bearer ([A-Za-z0-9_.-]{1,8192})$/.exec(req.get("authorization") ?? "")?.[1];
      if (!token) { reply(401, { error: "Owner sign-in required." }); return; }
      const user = await getAuth().verifyIdToken(token).catch(() => null);
      if (!user?.email_verified || user.email !== "trancongvuit@gmail.com") {
        reply(403, { error: "Owner approval required." }); return;
      }
      ownerUid = user.uid;
    }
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
      const page = metaPageDraftId.value(), version = metaPageDraftVersion.value(), token = metaPageDraftToken.value();
      if (dashboardPhotoPublishEnabled.value() !== "true" || page !== "1502064836325065" ||
          !/^v[0-9]{1,2}[.][0-9]+$/.test(version) || (await settingsRef.get()).data()?.killSwitch !== false) {
        reply(503, { error: "Photo publishing is off." }); return;
      }
      if (chatApproval) {
        const saved = (await photoDrafts.doc(chatApproval.id).get()).data() as PrivatePhotoDraft | undefined;
        if (!matchesPublicPhotoReview(saved, chatApproval.id, chatApproval.digest)) {
          reply(409, { error: "Photo is private, changed, or unavailable." }); return;
        }
        if (!await verifyApprovedOffer(saved.caption, chatApproval.sale)) {
          reply(412, { error: "Checkout did not verify the approved offer." }); return;
        }
      }
      const graph = async (suffix: string) => {
        const response = await fetch("https://graph.facebook.com/" + version + "/" + suffix, {
          headers: { Authorization: "Bearer " + token }, redirect: "error", signal: AbortSignal.timeout(6000),
        });
        if (!response.ok) throw new Error("Meta read failed.");
        return await response.json();
      };
      if ((await graph("me?fields=id").catch(() => null))?.id !== page) {
        reply(503, { error: "The Sevenfold Page credential could not be verified." }); return;
      }
      const transfers = db.collection("privatePhotoMetaTransfers");
      let claimed: PrivatePhotoDraft | undefined;
      const approvalBody = chatApproval ? JSON.stringify({ id: chatApproval.id, digest: chatApproval.digest }) : req.rawBody?.toString("utf8") ?? "";
      const result = await approveDashboardPhoto(approvalBody, {
        pageId: page, ownerUid, enabled: true, now: Date.now,
        async claim(id, digest, uid) {
          const claim = await db.runTransaction(async tx => {
            const ref = transfers.doc(id);
            const [prior, photo, settings] = await Promise.all([tx.get(ref), tx.get(photoDrafts.doc(id)), tx.get(settingsRef)]);
            if (prior.exists) return { state: "already_claimed" as const };
            const saved = photo.data() as PrivatePhotoDraft | undefined;
            if (settings.data()?.killSwitch !== false || (chatApproval && Date.now() >= chatApproval.expiresAt) || !matchesPublicPhotoReview(saved, id, digest)) return { state: "unavailable" as const };
            tx.create(ref, { id, digest, pageId: page, status: "publishing_public", approvedBy: uid, approvedAt: Date.now(),
              ...(chatApproval ? { approvalSource: "owner_chat", approvalRef: chatApproval.approvalRef } : {}) });
            return { state: "claimed" as const, saved };
          });
          if (claim.state === "claimed") claimed = claim.saved;
          return claim;
        },
        async publish() {
          if (!claimed || (await settingsRef.get()).data()?.killSwitch !== false) throw new Error("Photo publishing paused.");
          return postFacebookPhoto({ ...claimed, pageId: page, status: "draft" }, token, version);
        },
        async verify(postId) {
          const post = await graph(postId + "?fields=id,is_published");
          return post.id === postId && post.is_published === true;
        },
        async finish(id, outcome) {
          const now = Date.now();
          const batch = db.batch();
          batch.update(transfers.doc(id), { ...outcome, completedAt: now });
          batch.set(metaActivity().doc("photo-" + id), {
            kind: "photo", sourceId: id, status: outcome.status === "published" ? "published" : "needs_attention",
            ...(outcome.postId ? { postId: outcome.postId } : {}),
            ...(outcome.verifiedAt ? { lastVerifiedAt: outcome.verifiedAt } : {}),
            updatedAt: now, nextCheckAt: outcome.postId ? now : null,
          });
          await batch.commit();
        },
      });
      reply(result.status, result.body);
      return;
    }
    if (req.path === "/dashboard/reel") {
      const page = metaPageDraftId.value();
      const version = metaPageDraftVersion.value();
      if (metaPageDraftEnabled.value() !== "true" || page !== "1502064836325065" ||
          !/^v\d{1,3}\.\d{1,3}$/.test(version) || (await settingsRef.get()).data()?.killSwitch !== false) {
        reply(503, { error: "Meta draft handoff is disabled." }); return;
      }
      if (!req.rawBody || req.rawBody.length > 2048 || !req.is("application/json")) {
        reply(400, { error: "Invalid approval request." }); return;
      }
      const body: unknown = req.body;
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
      // Verify the Page before claiming the draft. This GET cannot publish.
      const pageResponse = await fetch("https://graph.facebook.com/" + version + "/me?fields=id", {
        headers: { Authorization: "Bearer " + token }, redirect: "error", signal: AbortSignal.timeout(6000),
      }).catch(() => null);
      const pageIdentity = pageResponse?.ok ? await pageResponse.json().catch(() => null) : null;
      if (pageIdentity?.id !== page) {
        reply(503, { error: "The Sevenfold Page credential could not be verified." }); return;
      }
      const post = await db.runTransaction(async tx => {
        const current = (await tx.get(ref)).data() as PlannedPost | undefined;
        if ((await tx.get(settingsRef)).data()?.killSwitch !== false || !approvedReel(current, id, digest) || !current?.videoUrl) return null;
        tx.update(ref, { status: "facebook_drafting", metaDraftDigest: digest });
        return { ...current, videoUrl: current.videoUrl };
      });
      if (!post) { reply(409, { error: "Reel has changed or was already submitted." }); return; }
      let videoId: string | undefined;
      let status: "facebook_draft" | "draft_review" = "draft_review";
      try {
        const facebook = createProviders({ NODE_ENV: "production", FACEBOOK_DRAFT_ENABLED: "true", FACEBOOK_PAGE_ID: page,
          FACEBOOK_GRAPH_VERSION: version, FACEBOOK_PAGE_ACCESS_TOKEN: token }, null).facebook!;
        const started = await facebook.start();
        if (!/^\d{5,32}$/.test(started.id)) throw new Error();
        videoId = started.id;
        if ((await settingsRef.get()).data()?.killSwitch !== false) throw new Error();
        await facebook.draft(videoId, started.uploadUrl, post.videoUrl, post.theme, post.caption, post.aiGenerated === true);
        status = "facebook_draft";
      } catch { /* An uncertain attempt must be checked in Meta, not automatically retried. */ }
      await db.runTransaction(async tx => {
        const current = (await tx.get(ref)).data();
        if (current?.status === "facebook_drafting" && current?.metaDraftDigest === digest) {
          tx.update(ref, { status, ...(videoId ? { facebookVideoId: videoId } : {}) });
        }
      });
      reply(200, { status, ...(videoId ? { videoId } : {}) });
      return;
    }
  } catch {
    reply(500, { error: "Meta draft handoff could not be confirmed. Check Meta before retrying." });
  }
}

const metaDraftAuto = defineString("META_PAGE_DRAFT_AUTO_ENABLED", { default: "false" });
const metaActivity = () => getFirestore().collection("metaDraftActivity");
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
  if ((await graph("me?fields=id")).id !== page) throw new Error("Meta Page identity did not match.");
  const paused = (await db.collection("settings").doc("main").get()).data()?.killSwitch !== false;
  if (!paused) {
    {
      const pending = await db.collection("posts")
        .where("metaAutoState", "==", "queued").limit(1).get();
      for (const saved of pending.docs) {
        const data = saved.data();
        const digest = createHash("sha256")
          .update(reelApprovalText({ ...data, id: saved.id } as PlannedPost)).digest("hex");
        const body = { id: saved.id, digest };
        let result: { code: number; body: Record<string, unknown> } = { code: 500, body: {} };
        await runMetaDraft({
          path: "/dashboard/reel", method: "POST", body, rawBody: Buffer.from(JSON.stringify(body)),
          get: () => undefined, is: () => "application/json",
        }, (code, value) => { result = { code, body: (value ?? {}) as Record<string, unknown> }; }, true);
        if (result.code === 503) continue;
        const r = result.body;
        const review = r.status === "facebook_draft";
        const now = Date.now();
        const record = {
          kind: "reel", sourceId: saved.id, status: review ? "pending_review" : "needs_attention",
          ...(typeof r.postId === "string" && r.postId.startsWith(page + "_") &&
            validMetaId(r.postId.slice(page.length + 1)) ? { postId: r.postId } : {}),
          ...(validMetaId(r.videoId) ? { videoId: r.videoId } : {}),
          updatedAt: now, nextCheckAt: review ? now : null,
        };
        const batch = db.batch();
        batch.set(metaActivity().doc("reel-" + saved.id), record);
        batch.update(saved.ref, { metaAutoState: "processed" });
        await batch.commit();
      }
    }
  }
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
          const [insights, media, clicks] = await Promise.all([
            graph(data.postId + "?fields=reactions.limit(0).summary(true),comments.limit(0).summary(true)").catch(() => null),
            graph(data.postId + "/insights?metric=post_media_view,post_total_media_view_unique&period=lifetime").catch(() => null),
            graph(data.postId + "/insights?metric=post_clicks,post_clicks_by_type&period=lifetime").catch(() => null),
          ]);
          const metric = (report: unknown, name: string): unknown => {
            const rows = (report as { data?: unknown[] } | null)?.data;
            const row = Array.isArray(rows) ? rows.find(x => (x as { name?: string } | null)?.name === name) : null;
            const values = (row as { values?: { value: unknown }[] } | null)?.values;
            return Array.isArray(values) && values.length === 1 ? values[0]?.value : undefined;
          };
          const breakdown = metric(clicks, "post_clicks_by_type") as Record<string, unknown> | undefined;
          for (const [field, value] of Object.entries({
            views: metric(media, "post_media_view"),
            uniqueViewers: metric(media, "post_total_media_view_unique"),
            postClicks: metric(clicks, "post_clicks"),
            linkClicks: breakdown?.["link clicks"],
          })) {
            if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
              refresh[field] = value;
              refresh[field + "VerifiedAt"] = now;
            }
          }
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
