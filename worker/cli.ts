import { MemoryStore } from "./store.ts";
import { runOnce } from "./run.ts";
import { cleanup } from "./cleanup.ts";

// Local quick test: `npm run run:once` (add `-- --live` only once real posting exists).
// Uses in-memory sample data, so nothing is posted and nothing is spent.
const store = new MemoryStore();
store.settings.dryRun = !process.argv.includes("--live");
store.settings.killSwitch = process.argv.includes("--kill");

for (let day = 1; day <= 3; day++) {
  store.posts.push({
    id: `sample-${day}`, horizon: 30, day, theme: "Sample theme", hook: "Sample hook",
    script: "Sample script", caption: "Sample caption", platforms: ["facebook"], status: "planned",
  });
}

const result = await runOnce(store);
const removed = await cleanup(store, result.runId);

console.log(`dryRun=${store.settings.dryRun} killSwitch=${store.settings.killSwitch}`);
console.log(`Processed ${result.processed} posts, cleaned ${removed} logs`);
for (const l of await store.listLogs()) console.log(`[${l.status}] ${l.step}: ${l.message}`);
for (const p of store.posts) console.log(`post ${p.id}: ${p.status}`);
