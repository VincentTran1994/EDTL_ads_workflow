import { randomUUID } from "node:crypto";
import { createFirestoreStore } from "./firestore-store.ts";
import { runOnce } from "./run.ts";
import { createProviders } from "./providers.ts";
import { runVideoWorkflow } from "./video-workflow.ts";
import { cleanup } from "./cleanup.ts";
import { loadApprovedContext } from "./context.ts";
import { mockProviders } from "./providers/index.ts";
import type { Providers } from "./providers/types.ts";

const store = createFirestoreStore();
const providers: Providers = mockProviders;

const runId = randomUUID();
const approvedContext = loadApprovedContext();
const result = await runOnce(store, runId, providers, approvedContext);
await runVideoWorkflow(store, () => createProviders(process.env, approvedContext), runId);
const removed = await cleanup(store, runId);
console.log(`run ${runId}: processed ${result.processed} posts, cleaned ${removed} logs`);
