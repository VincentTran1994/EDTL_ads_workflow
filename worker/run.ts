import { makeLog } from "../src/lib/retention.ts";
import { PRODUCT_LABELS } from "../src/lib/brief.ts";
import type { PlannedPost } from "../src/lib/types.ts";
import type { Store } from "./store.ts";
import { usableContext, type ApprovedContext } from "./context.ts";
import { mockProviders } from "./providers/index.ts";
import type { Providers } from "./providers/types.ts";

// One scheduled run. Honors the kill switch and dry-run flag, and logs every step.
// Nothing here publishes or spends: posts only ever reach "awaiting_approval".
export async function runOnce(
  store: Store,
  runId: string = `run-${Date.now()}`,
  providers: Providers = mockProviders,
  approvedContext: ApprovedContext | null = null,
) {
  const settings = await store.getSettings();
  const prefix = settings.dryRun ? "[dry-run] " : "";

  if (settings.killSwitch) {
    await store.addLog(makeLog({ runId, step: "plan", status: "skipped", message: "Kill switch is on" }));
    return { runId, processed: 0 };
  }

  const ctx = usableContext(approvedContext);

  // 1. Owner-accepted briefs become planned posts, but only with approved EDTL context.
  // All assistant campaign briefs are review-only; creative comes from ChatGPT/HeyGen MCP.
  const accepted = (await store.listAcceptedBriefsWithoutPost()).filter(b => !b.source.assistant && !b.video);
  if (accepted.length && !ctx) {
    await store.addLog(makeLog({
      runId, step: "plan", status: "skipped",
      message: `${accepted.length} accepted brief(s) waiting: approved EDTL context is missing or not approved (content/approved-context.json)`,
    }));
  } else {
    for (const b of accepted) {
      const post: PlannedPost = {
        id: `brief-${b.id}`, horizon: 30, day: 1,
        theme: b.brief.products.map((p) => PRODUCT_LABELS[p]).join(", "),
        hook: b.brief.offer ?? b.brief.objective,
        script: "", caption: "", platforms: ["facebook"], status: "planned", briefId: b.id,
        generateVideo: true,
        aiGenerated: true,
      };
      await store.createPost(post);
      await store.markBriefConverted(b.id, post.id, Date.now());
      await store.addLog(makeLog({ runId, step: "plan", status: "ok", message: `${prefix}Brief ${b.id} -> post ${post.id}` }));
    }
  }

  // 2. Generate script/caption/video for planned posts, then queue for video approval.
  // Sample posts are exercised only in dry runs. Live creative uses the video workflow.
  const due = settings.dryRun ? (await store.listDuePosts()).filter((post) => !post.generateVideo) : [];
  let processed = 0;

  for (const post of due) {
    let current = post;
    try {
      let gen;
      if (post.briefId) {
        const brief = await store.getBrief(post.briefId);
        if (!brief || brief.source.assistant || brief.status !== "accepted" || !ctx) {
          await store.addLog(makeLog({ runId, step: "script", status: "skipped", message: `Post ${post.id}: brief not accepted or context not approved` }));
          continue;
        }
        gen = { brief: brief.brief, context: ctx };
      }

      if (!post.script) {
        const s = await providers.scripts.generate(post, gen);
        current = { ...current, script: s.script, caption: s.caption };
        await store.updatePost(current);
        await store.addLog(makeLog({ runId, step: "script", status: "ok", message: `${prefix}Post ${post.id} script generated` }));
      }

      if (!current.videoUrl) {
        let videoUrl: string;
        try {
          videoUrl = await providers.video.render(current, current.script);
        } catch (e) {
          await store.addLog(makeLog({ runId, step: "video", status: "failed", message: `Post ${post.id}: ${String(e)}` }));
          continue; // stays "planned"; script is saved so it is not regenerated
        }
        current = { ...current, videoUrl };
      }

      await store.updatePost({ ...current, status: "awaiting_approval" });
      await store.addLog(makeLog({ runId, step: "approval", status: "ok", message: `${prefix}Post ${post.id} queued for approval` }));
      processed++;
    } catch (err) {
      await store.addLog(makeLog({ runId, step: "post", status: "failed", message: `Post ${post.id}: ${String(err)}` }));
    }
  }

  return { runId, processed };
}
