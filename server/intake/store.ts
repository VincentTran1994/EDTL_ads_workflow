import type { CampaignBriefRecord } from "../../src/lib/campaign.ts";

export interface CreateOptions {
  /** Same payload from any key within this window is treated as a duplicate. */
  duplicateSinceMs: number;
  /** e.g. "2026120814"; one rate bucket per assistant per hour. */
  hourBucket: string;
  maxPerHour: number;
}

export type CreateOutcome =
  | { outcome: "created" | "replayed" | "duplicate"; record: CampaignBriefRecord }
  | { outcome: "conflict"; existingId: string }
  | { outcome: "rate_limited" };

/**
 * The intake API only ever creates drafts. There is deliberately no method here
 * (or anywhere in server/intake) that touches posts, providers or ad platforms.
 */
export interface IntakeStore {
  create(
    record: CampaignBriefRecord,
    keyHash: string,
    payloadHash: string,
    opts: CreateOptions,
  ): Promise<CreateOutcome>;
}

export class MemoryIntakeStore implements IntakeStore {
  records = new Map<string, CampaignBriefRecord>();
  keys = new Map<string, { payloadHash: string; id: string }>();
  rate = new Map<string, number>();

  async create(record: CampaignBriefRecord, keyHash: string, payloadHash: string, opts: CreateOptions): Promise<CreateOutcome> {
    const existing = this.keys.get(keyHash);
    if (existing) {
      if (existing.payloadHash === payloadHash) return { outcome: "replayed", record: this.records.get(existing.id)! };
      return { outcome: "conflict", existingId: existing.id };
    }
    for (const r of this.records.values()) {
      if (r.payloadHash === payloadHash && r.createdAt >= opts.duplicateSinceMs) {
        return { outcome: "duplicate", record: r };
      }
    }
    const bucket = `${record.source.assistant}-${opts.hourBucket}`;
    const used = this.rate.get(bucket) ?? 0;
    if (used >= opts.maxPerHour) return { outcome: "rate_limited" };
    this.rate.set(bucket, used + 1);
    this.keys.set(keyHash, { payloadHash, id: record.id });
    this.records.set(record.id, record);
    return { outcome: "created", record };
  }
}
