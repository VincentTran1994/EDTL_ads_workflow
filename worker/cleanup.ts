import { makeLog, selectExpired } from "../src/lib/retention.ts";
import type { Store } from "./store.ts";

const BATCH = 500;

export async function cleanup(store: Store, runId: string, now: number = Date.now()): Promise<number> {
  const expired = selectExpired(await store.listLogs(), now);
  for (let i = 0; i < expired.length; i += BATCH) {
    await store.deleteLogs(expired.slice(i, i + BATCH).map((l) => l.id));
  }
  await store.addLog(
    makeLog({ runId, step: "cleanup", status: "ok", message: `Deleted ${expired.length} expired log records` }, now),
  );
  return expired.length;
}
