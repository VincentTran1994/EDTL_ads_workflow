import type { LogRecord, RunStatus } from "./types.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

export const RETENTION_DAYS = { ok: 30, skipped: 30, failed: 90, summary: 365 } as const;
export const MAX_MESSAGE_CHARS = 1000;

export function computeExpiresAt(status: RunStatus, createdAt: number): number {
  return createdAt + RETENTION_DAYS[status] * DAY_MS;
}

export function truncateMessage(message: string): string {
  return message.length > MAX_MESSAGE_CHARS ? message.slice(0, MAX_MESSAGE_CHARS) + "…" : message;
}

export function makeLog(
  partial: Pick<LogRecord, "runId" | "step" | "status" | "message">,
  now: number = Date.now(),
): LogRecord {
  return {
    ...partial,
    id: `${partial.runId}-${partial.step}-${now}`,
    message: truncateMessage(partial.message),
    createdAt: now,
    expiresAt: computeExpiresAt(partial.status, now),
  };
}

export function selectExpired(logs: LogRecord[], now: number = Date.now()): LogRecord[] {
  return logs.filter((l) => l.expiresAt <= now);
}
