"use client";

import { useEffect, useState } from "react";
import {
  collection, doc, onSnapshot, orderBy, limit, query, setDoc, writeBatch, getFirestore, runTransaction,
} from "firebase/firestore";
import {
  GoogleAuthProvider, getAuth, onAuthStateChanged, signInWithPopup, signOut, type User,
} from "firebase/auth";
import { app } from "./firebase";
import { DEFAULT_SETTINGS } from "./types";
import type { LogRecord, PlannedPost, Settings } from "./types";
import { SAMPLE_POSTS } from "./sample-data";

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
    ];
    return () => unsubs.forEach((u) => u());
  }, [enabled]);

  return {
    settings, posts, logs, error,
    saveSettings: (next: Settings) => setDoc(doc(db, "settings", "main"), next),
    addVideoTopic: async (theme: string, day: number) => {
      if (!theme.trim() || theme.length > 160 || !Number.isInteger(day) || day < 1 || day > 90) {
        throw new Error("Enter a topic and a campaign day between 1 and 90.");
      }
      const ref = doc(collection(db, "posts"));
      const post: PlannedPost = {
        id: ref.id, theme: theme.trim(), day, horizon: day <= 30 ? 30 : day <= 60 ? 60 : 90,
        hook: "", script: "", caption: "", platforms: ["facebook"], status: "planned", generateVideo: true,
      };
      await setDoc(ref, post);
    },
    reviewPost: async (expected: PlannedPost, status: "approved" | "rejected", publishAt: number) => {
      const ref = doc(db, "posts", expected.id);
      await runTransaction(db, async (tx) => {
        const post = (await tx.get(ref)).data() as PlannedPost | undefined;
        if (post?.status !== "awaiting_approval" || post.heygenVideoId !== expected.heygenVideoId) {
          throw new Error("This post changed. Check the latest version before reviewing it.");
        }
        if (status === "approved" && post.generateVideo) {
          if (!post.videoUrl || !post.heygenVideoId || !Number.isFinite(publishAt)) {
            throw new Error("A finished video and a valid publish time are required.");
          }
          tx.update(ref, { status, publishAt });
        } else {
          tx.update(ref, { status });
        }
      });
    },
    seedSamplePlan: async () => {
      const batch = writeBatch(db);
      SAMPLE_POSTS.forEach((p) => batch.set(doc(db, "posts", p.id), p));
      await batch.commit();
    },
  };
}
