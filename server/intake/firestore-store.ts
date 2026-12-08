import type { Firestore } from "firebase-admin/firestore";
import type { CampaignBriefRecord } from "../../src/lib/campaign.ts";
import type { CreateOptions, CreateOutcome, IntakeStore } from "./store.ts";

// Collections: campaignBriefs/{id}, intakeKeys/{keyHash}, intakeRate/{assistant-hourBucket}.
// intakeKeys and intakeRate have no client rules, so only the Admin SDK can touch them.
// Queries use a single equality filter, so no composite index is required.
export class FirestoreIntakeStore implements IntakeStore {
  private db: Firestore;
  constructor(db: Firestore) {
    this.db = db;
  }

  create(record: CampaignBriefRecord, keyHash: string, payloadHash: string, opts: CreateOptions): Promise<CreateOutcome> {
    const keyRef = this.db.collection("intakeKeys").doc(keyHash);
    const rateRef = this.db.collection("intakeRate").doc(`${record.source.assistant}-${opts.hourBucket}`);
    const briefRef = this.db.collection("campaignBriefs").doc(record.id);
    const dupQuery = this.db.collection("campaignBriefs").where("payloadHash", "==", payloadHash).limit(10);

    return this.db.runTransaction(async (tx): Promise<CreateOutcome> => {
      const keySnap = await tx.get(keyRef);
      if (keySnap.exists) {
        const k = keySnap.data() as { payloadHash: string; id: string };
        if (k.payloadHash !== payloadHash) return { outcome: "conflict", existingId: k.id };
        const prev = await tx.get(this.db.collection("campaignBriefs").doc(k.id));
        return { outcome: "replayed", record: prev.data() as CampaignBriefRecord };
      }
      const dups = await tx.get(dupQuery);
      const dup = dups.docs
        .map((d) => d.data() as CampaignBriefRecord)
        .find((r) => r.createdAt >= opts.duplicateSinceMs);
      if (dup) return { outcome: "duplicate", record: dup };

      const rateSnap = await tx.get(rateRef);
      const used = rateSnap.exists ? ((rateSnap.data() as { count: number }).count ?? 0) : 0;
      if (used >= opts.maxPerHour) return { outcome: "rate_limited" };

      tx.set(rateRef, { count: used + 1 });
      tx.set(keyRef, { payloadHash, id: record.id, createdAt: record.createdAt });
      tx.set(briefRef, record);
      return { outcome: "created", record };
    });
  }
}
