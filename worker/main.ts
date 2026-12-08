import { createFirestoreStore } from "./firestore-store.ts";
import { runOnce } from "./run.ts";
import { cleanup } from "./cleanup.ts";
import { loadApprovedContext } from "./context.ts";
import { createGeminiScripts, mockProviders, unavailableVideo } from "./providers/index.ts";
import type { Providers } from "./providers/types.ts";

// Entry point for GitHub Actions. Dry-run (the default) uses mock providers and calls nothing external.
// Live runs use Gemini for text only; video fails visibly until a HeyGen provider exists.
// Paid-ad creation is not implemented anywhere.
const store = createFirestoreStore();
const settings = await store.getSettings();

let providers: Providers = mockProviders;
if (!settings.dryRun) {
  const key = process.env.GEMINI_API_KEY;
  providers = { ...mockProviders, scripts: key ? createGeminiScripts(key) : mockProviders.scripts, video: unavailableVideo };
  if (!key) console.warn("GEMINI_API_KEY not set: using mock scripts");
}

const result = await runOnce(store, undefined, providers, loadApprovedContext());
const removed = await cleanup(store, result.runId);
console.log(`run ${result.runId}: processed ${result.processed} posts, cleaned ${removed} logs`);
process.exit(0);
