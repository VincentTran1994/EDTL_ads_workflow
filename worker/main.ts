import { randomUUID } from "node:crypto";
import { createFirestoreStore } from "./firestore-store.ts";
import { createProviders } from "./providers.ts";
import { runVideoWorkflow } from "./video-workflow.ts";
import { cleanup } from "./cleanup.ts";

const store = createFirestoreStore();
const runId = randomUUID();
await runVideoWorkflow(store, () => createProviders(process.env), runId);
const removed = await cleanup(store, runId);
console.log(`run ${runId}: cleaned ${removed} logs`);
