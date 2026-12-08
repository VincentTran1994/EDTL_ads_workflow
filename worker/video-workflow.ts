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
    .filter((post) => post.platforms.includes("facebook"))
    .sort((a, b) => a.day - b.day || a.id.localeCompare(b.id));

  const due = posts
    .filter((post) => post.status === "approved" && post.heygenVideoId && post.publishAt !== undefined &&
      post.publishAt <= now)
    .sort((a, b) => a.publishAt! - b.publishAt!)[0];
  if (due?.heygenVideoId && providers.facebook) {
    let claimed: PlannedPost | undefined;
    try {
      const render = await providers.getRender(due.heygenVideoId);
      if (render.status === "failed") {
        await store.transition(due, { status: "video_failed" });
        await log("post", "failed", `HeyGen video unavailable for ${due.id}`);
      }
      const day = new Date(now).toISOString().slice(0, 10);
      if (render.status === "completed" && await store.transition(due, { status: "publishing" }, day)) {
        claimed = { ...due, status: "publishing" };
        const { id, uploadUrl } = await providers.facebook.start();
        if (!await store.transition(claimed, { facebookVideoId: id })) {
          throw new Error("Could not record the Facebook upload ID");
        }
        await providers.facebook.publish(id, uploadUrl, render.url, due.caption);
        if (!await store.transition(claimed, { status: "posted" })) {
          throw new Error("Could not record the Facebook publish result");
        }
        claimed = undefined;
        await log("post", "ok", `Facebook accepted post ${due.id} (video ${id})`);
      }
    } catch (error) {
      if (claimed) await store.transition(claimed, { status: "publish_review" });
      await log("post", "failed", `${due.id}: ${error}`);
    }
  }

  const active = posts.find((post) => post.status === "rendering");
  let rendering = active;
  try {
    if (!rendering) {
      if (posts.filter((post) => ["awaiting_approval", "approved"].includes(post.status)).length >= 3) return;
      const next = posts.find((post) => post.status === "planned");
      if (!next) return;
      const copy = await providers.writeCopy(next.theme);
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
