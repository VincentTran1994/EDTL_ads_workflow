import type { Firestore } from "firebase-admin/firestore";
import type { PhotoDraft, PhotoStore } from "./photo-publish.ts";

export function photoPublishStore(db: Firestore): PhotoStore {
  const ref = (id: string) => db.collection("socialPhotoDrafts").doc(id);
  return {
    stage: (draft) => db.runTransaction(async tx => {
      const row = ref(draft.id);
      const previous = (await tx.get(row)).data() as PhotoDraft | undefined;
      if (previous) return previous;
      tx.create(row, draft);
      return draft;
    }),
    async get(id) { return (await ref(id).get()).data() as PhotoDraft | undefined ?? null; },
    claim: (id, digest, now) => db.runTransaction(async tx => {
      const row = ref(id);
      const draft = (await tx.get(row)).data() as PhotoDraft | undefined;
      const settings = (await tx.get(db.collection("settings").doc("main"))).data();
      if (!draft || draft.digest !== digest || draft.status !== "draft" || settings?.killSwitch !== false) return null;
      tx.update(row, { status: "publishing", dispatchStartedAt: now });
      return draft;
    }),
    finish: (id, digest, attempt, now) => db.runTransaction(async tx => {
      const row = ref(id);
      const draft = (await tx.get(row)).data() as PhotoDraft | undefined;
      if (!draft || draft.digest !== digest || draft.status !== "publishing") throw new Error("Publish claim was lost.");
      tx.update(row, { ...attempt, dispatchFinishedAt: now });
    }),
  };
}
