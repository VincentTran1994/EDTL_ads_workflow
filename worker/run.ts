import { makeLog } from "../src/lib/retention.ts";
import type { Store } from "./store.ts";

// One scheduled run: honors the kill switch and dry-run flag, and logs every step.
// Video generation and platform posting are stubbed until API keys and approvals exist.
export async function runOnce(store: Store, runId: string = `run-${Date.now()}`) {
  const settings = await store.getSettings();

  if (settings.killSwitch) {
    await store.addLog(makeLog({ runId, step: "plan", status: "skipped", message: "Kill switch is on" }));
    return { runId, processed: 0 };
  }

  const due = await store.listDuePosts();
  let processed = 0;

  for (const post of due) {
    try {
      // TODO: Gemini script generation, HeyGen video, approval queue.
      await store.updatePost({ ...post, status: "awaiting_approval" });
      await store.addLog(
        makeLog({
          runId,
          step: "approval",
          status: "ok",
          message: `${settings.dryRun ? "[dry-run] " : ""}Post ${post.id} queued for approval`,
        }),
      );
      processed++;
    } catch (err) {
      await store.addLog(
        makeLog({ runId, step: "post", status: "failed", message: `Post ${post.id}: ${String(err)}` }),
      );
    }
  }

  return { runId, processed };
}
