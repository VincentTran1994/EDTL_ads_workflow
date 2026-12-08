import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import type { LogRecord, PlannedPost, Settings } from "../src/lib/types.ts";
import { DEFAULT_SETTINGS } from "../src/lib/types.ts";
import type { VideoStore } from "./store.ts";

// Reads the service account from FIREBASE_SERVICE_ACCOUNT (JSON string, from a GitHub secret).
export function createFirestoreStore(): VideoStore {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not set");
  if (!getApps().length) {
    initializeApp({ credential: cert(JSON.parse(raw)) });
  }
  const db = getFirestore();

  return {
    async getSettings(): Promise<Settings> {
      const snap = await db.doc("settings/main").get();
      return { ...DEFAULT_SETTINGS, ...((snap.data() as Partial<Settings>) ?? {}) };
    },
    async addLog(log: LogRecord) {
      await db.collection("logs").doc(log.id).set(log);
    },
    async listLogs() {
      const snap = await db.collection("logs").get();
      return snap.docs.map((d) => d.data() as LogRecord);
    },
    async deleteLogs(ids: string[]) {
      const batch = db.batch();
      ids.forEach((id) => batch.delete(db.collection("logs").doc(id)));
      await batch.commit();
    },
    async listDuePosts() {
      const snap = await db.collection("posts").where("status", "==", "planned").get();
      return snap.docs.map((d) => d.data() as PlannedPost);
    },
    async listVideoPosts() {
      const snap = await db.collection("posts").where("generateVideo", "==", true).get();
      return snap.docs.map((d) => d.data() as PlannedPost);
    },
    async transition(post: PlannedPost, changes: Partial<PlannedPost>, publishDay?: string) {
      const ref = db.collection("posts").doc(post.id);
      const slot = publishDay ? db.collection("facebookPublishDays").doc(publishDay) : undefined;
      return db.runTransaction(async (tx) => {
        const [current, settings, reserved] = await Promise.all([
          tx.get(ref), tx.get(db.doc("settings/main")), slot && tx.get(slot),
        ]);
        const flags = { ...DEFAULT_SETTINGS, ...settings.data() };
        const saved = current.data() as PlannedPost | undefined;
        if (!saved?.generateVideo || saved.status !== post.status ||
            saved.heygenVideoId !== post.heygenVideoId || saved.publishAt !== post.publishAt ||
            reserved?.exists) return false;
        const startingExternalWork = changes.status === "publishing" ||
          (post.status === "planned" && changes.status === "rendering");
        if (startingExternalWork && (flags.dryRun || flags.killSwitch)) return false;
        if (slot) tx.create(slot, { postId: post.id });
        tx.update(ref, changes);
        return true;
      });
    },
    async updatePost(post: PlannedPost) {
      await db.collection("posts").doc(post.id).set(post);
    },
  };
}
