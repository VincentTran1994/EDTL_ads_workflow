import { initializeApp, getApps } from "firebase/app";

// Web config values are public identifiers, not secrets. Access is enforced by
// Firestore security rules (owner-only) and Firebase Auth.
export const firebaseConfig = {
  apiKey: "AIzaSyBQq7UA-X-ZFLUSTOUwAr78qLMmWd2Tj94",
  authDomain: "edtl-ads.firebaseapp.com",
  projectId: "edtl-ads",
  storageBucket: "edtl-ads.firebasestorage.app",
  messagingSenderId: "619070741695",
  appId: "1:619070741695:web:2c6cc541f09b9ae58e3a0a",
};

export const app = getApps()[0] ?? initializeApp(firebaseConfig);
