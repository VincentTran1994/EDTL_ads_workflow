import { makeLog } from "../src/lib/retention.ts";
import type { PlannedPost, RunStep } from "../src/lib/types.ts";
import type { VideoProviders } from "./providers.ts";
import type { VideoStore } from "./store.ts";

const HOUR = 60 * 60 * 1000;

export async function runVideoWorkflow(
  store: VideoStore,
  loadProviders: () => VideoProviders,
  runId: string,
  now = Date.now(),
) {
  const log = (step: RunStep, status: "ok" | "failed" | "skipped", message: string) =>
    store.addLog(makeLog({ runId, step, status, message }, now));
  const settings = await store.getSettings();
  if (settings.dryRun || settings.killSwitch) {
    await log("plan", "skipped", settings.killSwitch ? "Kill switch is on" : "Dry-run: no provider calls");
    return;
  }

  const providers = loadProviders();
  const posts = (await store.listVideoPosts())
    .filter((post) => post.platforms.includes("facebook") && !post.briefId)
    .sort((a, b) => a.day - b.day || a.id.localeCompare(b.id));

  const due = posts.find((post) => !post.manualMetaHandoff && post.status === "awaiting_approval" &&
    (post.heygenVideoId || post.videoUrl));
  if (due && providers.facebook) {
    let claimed: PlannedPost | undefined;
    try {
      const render = due.heygenVideoId ? await providers.getRender(due.heygenVideoId) :
        { status: "completed" as const, url: due.videoUrl! };
      if (render.status === "failed") {
        await store.transition(due, { status: "video_failed" });
        await log("post", "failed", `HeyGen video unavailable for ${due.id}`);
      }
      const day = new Date(now).toISOString().slice(0, 10);
      if (render.status === "completed" && await store.transition(due, { status: "facebook_drafting" }, day)) {
        claimed = { ...due, status: "facebook_drafting" };
        const { id, uploadUrl } = await providers.facebook.start();
        if (!await store.transition(claimed, { facebookVideoId: id })) {
          throw new Error("Could not record the Facebook upload ID");
        }
        await providers.facebook.draft(id, uploadUrl, render.url, due.theme, due.caption,
          due.aiGenerated ?? Boolean(due.heygenVideoId));
        if (!await store.transition(claimed, { status: "facebook_draft" })) {
          throw new Error("Could not record the Facebook draft result");
        }
        claimed = undefined;
        await log("post", "ok", `Facebook accepted draft ${due.id} (video ${id})`);
      }
    } catch (error) {
      if (claimed) await store.transition(claimed, { status: "draft_review" });
      await log("post", "failed", `${due.id}: ${error}`);
    }
  }

  const active = posts.find((post) => post.status === "rendering");
  let rendering = active;
  try {
    if (!rendering) {
      if (posts.filter((post) => ["awaiting_approval", "facebook_draft"].includes(post.status)).length >= 3) return;
      const next = posts.find((post) => post.status === "planned");
      if (!next) return;
      const brief = next.briefId ? await store.getBrief(next.briefId) : null;
      if (next.briefId && brief?.status !== "accepted") {
        await log("script", "skipped", `Brief for ${next.id} is no longer accepted`);
        return;
      }
      const copy = next.script && next.caption ? { hook: next.hook, script: next.script, caption: next.caption } :
        await providers.writeCopy(next.theme, brief?.brief);
      const changes = { ...copy, status: "rendering", renderRequestedAt: now } as const;
      if (!await store.transition(next, changes)) return;
      rendering = { ...next, ...changes };
    }

    if (!rendering.heygenVideoId) {
      if (now - (rendering.renderRequestedAt ?? 0) >= 23 * HOUR) {
        await store.transition(rendering, { status: "video_failed" });
        await log("video", "failed", `Check HeyGen for an unconfirmed render for ${rendering.id}`);
        return;
      }
      const id = await providers.startRender(rendering);
      if (await store.transition(rendering, { heygenVideoId: id })) {
        await log("video", "ok", `HeyGen accepted render for ${rendering.id}`);
      }
      return;
    }

    const result = await providers.getRender(rendering.heygenVideoId);
    if (result.status === "completed") {
      if (await store.transition(rendering, { status: "awaiting_approval", videoUrl: result.url })) {
        await log("approval", "ok", `Video ready for review for ${rendering.id}`);
      }
    } else if (result.status === "failed") {
      await store.transition(rendering, { status: "video_failed" });
      await log("video", "failed", `HeyGen render failed for ${rendering.id}`);
    }
  } catch (error) {
    await log("video", "failed", `${rendering?.id ?? "Script generation"}: ${error}`);
  }
}
