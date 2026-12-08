"use client";

import { useEffect, useState } from "react";
import {
  collection, doc, onSnapshot, orderBy, limit, query, setDoc, writeBatch, getFirestore,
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
    setPostStatus: (id: string, status: PlannedPost["status"]) =>
      setDoc(doc(db, "posts", id), { status }, { merge: true }),
    seedSamplePlan: async () => {
      const batch = writeBatch(db);
      SAMPLE_POSTS.forEach((p) => batch.set(doc(db, "posts", p.id), p));
      batch.set(doc(db, "settings", "main"), DEFAULT_SETTINGS);
      await batch.commit();
    },
  };
}
