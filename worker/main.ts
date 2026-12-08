import { createFirestoreStore } from "./firestore-store.ts";
import { runOnce } from "./run.ts";
import { cleanup } from "./cleanup.ts";

// Entry point for GitHub Actions. Posting is still stubbed, so a live run only queues approvals.
const store = createFirestoreStore();
const result = await runOnce(store);
const removed = await cleanup(store, result.runId);
console.log(`run ${result.runId}: processed ${result.processed} posts, cleaned ${removed} logs`);
process.exit(0);
