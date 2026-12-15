"use client";

import { useEffect, useState } from "react";
import {
  arrayUnion, collection, doc, onSnapshot, orderBy, limit, query, setDoc, updateDoc, writeBatch, getFirestore, runTransaction,
} from "firebase/firestore";
import {
  GoogleAuthProvider, getAuth, onAuthStateChanged, signInWithPopup, signOut, type User,
} from "firebase/auth";
import { app } from "./firebase";
import { DEFAULT_SETTINGS } from "./types";
import type { MetaActivity, LogRecord, PlannedPost, Settings } from "./types";
import { SAMPLE_POSTS } from "./sample-data";
import type { CampaignBrief } from "./brief";
import type { AuditAction, BriefStatus, CampaignBriefRecord } from "./campaign";

export const OWNER_EMAIL = "trancongvuit@gmail.com";

const db = getFirestore(app);
const auth = getAuth(app);

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => onAuthStateChanged(auth, (u) => { setUser(u); setReady(true); }), []);
  return {
    user,
    ready,
    isOwner: !!user && user.email === OWNER_EMAIL && user.emailVerified,
    signIn: () => signInWithPopup(auth, new GoogleAuthProvider()),
    signOut: () => signOut(auth),
  };
}

export function useDashboardData(enabled: boolean) {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [posts, setPosts] = useState<PlannedPost[]>([]);
  const [logs, setLogs] = useState<LogRecord[]>([]);
  const [metaActivity, setMetaActivity] = useState<MetaActivity[]>([]);
  const [metaReadError, setMetaReadError] = useState(false);
  const [briefs, setBriefs] = useState<CampaignBriefRecord[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const onErr = (e: Error) => setError(e.message);
    const unsubs = [
      onSnapshot(doc(db, "settings", "main"), (s) => {
        if (s.exists()) setSettings({ ...DEFAULT_SETTINGS, ...(s.data() as Partial<Settings>) });
      }, onErr),
      onSnapshot(collection(db, "posts"), (s) => {
        setPosts(s.docs.map((d) => d.data() as PlannedPost).sort((a, b) => a.day - b.day));
      }, onErr),
      onSnapshot(query(collection(db, "logs"), orderBy("createdAt", "desc"), limit(50)), (s) => {
        setLogs(s.docs.map((d) => d.data() as LogRecord));
      }, onErr),
      onSnapshot(query(collection(db, "metaDraftActivity"), orderBy("updatedAt", "desc"), limit(30)),
        s => { setMetaActivity(s.docs.map(d => d.data() as MetaActivity)); setMetaReadError(false); },
        () => setMetaReadError(true)),
      onSnapshot(query(collection(db, "campaignBriefs"), orderBy("createdAt", "desc"), limit(100)), (s) => {
        setBriefs(s.docs.map((d) => d.data() as CampaignBriefRecord));
      }, onErr),
    ];
    return () => unsubs.forEach((u) => u());
  }, [enabled]);

  return {
    settings, posts, logs, briefs, error, metaActivity, metaReadError,
    /** Owner edit of the brief content. Status is unchanged; every change is audited. */
    editBrief: (id: string, brief: CampaignBrief) =>
      updateDoc(doc(db, "campaignBriefs", id), {
        brief, updatedAt: Date.now(),
        audit: arrayUnion({ at: Date.now(), actor: "owner", action: "edited" satisfies AuditAction }),
      }),
    /** Campaign approval only. Video approval and paid launch are separate and not touched here. */
    decideBrief: (id: string, status: Exclude<BriefStatus, "draft">, note?: string) =>
      updateDoc(doc(db, "campaignBriefs", id), {
        status,
        "approvals.campaign": status === "accepted" ? "approved" : status,
        updatedAt: Date.now(),
        ...(note ? { ownerNote: note } : {}),
        audit: arrayUnion({ at: Date.now(), actor: "owner", action: status satisfies AuditAction, ...(note ? { note } : {}) }),
      }),
    saveSettings: (next: Settings) => setDoc(doc(db, "settings", "main"), next),
    addVideoTopic: async (theme: string, day: number, videoUrl?: string, caption?: string, aiGenerated = false) => {
      if (!theme.trim() || theme.length > 160 || !Number.isInteger(day) || day < 1 || day > 90) {
        throw new Error("Enter a topic and a campaign day between 1 and 90.");
      }
      if (videoUrl && (!/^https:\/\/[^\s]+$/i.test(videoUrl) || !caption?.trim())) {
        throw new Error("A video needs a public HTTPS URL and a caption.");
      }
      const ref = doc(collection(db, "posts"));
      const post: PlannedPost = {
        id: ref.id, theme: theme.trim(), day, horizon: day <= 30 ? 30 : day <= 60 ? 60 : 90,
        hook: "", script: "", caption: caption?.trim() ?? "", platforms: ["facebook"],
        status: videoUrl ? "awaiting_approval" : "planned", generateVideo: true, manualMetaHandoff: true,
        ...(videoUrl ? { metaAutoState: "queued" } : {}),
        ...(videoUrl ? { videoUrl, aiGenerated } : { aiGenerated: true }),
      };
      await setDoc(ref, post);
    },
    reviewPost: async (expected: PlannedPost, status: "approved" | "rejected") => {
      const ref = doc(db, "posts", expected.id);
      await runTransaction(db, async (tx) => {
        const post = (await tx.get(ref)).data() as PlannedPost | undefined;
        if (post?.status !== "awaiting_approval" || post.generateVideo) {
          throw new Error("This post changed. Check the latest version before reviewing it.");
        }
        tx.update(ref, { status });
      });
    },
    seedSamplePlan: async () => {
      const batch = writeBatch(db);
      SAMPLE_POSTS.forEach((p) => batch.set(doc(db, "posts", p.id), p));
      await batch.commit();
    },
  };
}
