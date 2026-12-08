import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { FirestoreIntakeStore } from "./firestore-store.ts";
import { createIntakeServer } from "./http.ts";

// Env: FIREBASE_SERVICE_ACCOUNT (JSON), INTAKE_TOKEN_HASHES (JSON {"chatgpt":"<sha256 hex>",...}), PORT.
const sa = process.env.FIREBASE_SERVICE_ACCOUNT;
const hashes = process.env.INTAKE_TOKEN_HASHES;
if (!sa || !hashes) {
  console.error("Set FIREBASE_SERVICE_ACCOUNT and INTAKE_TOKEN_HASHES (see docs/campaign-intake.md)");
  process.exit(1);
}
if (!getApps().length) initializeApp({ credential: cert(JSON.parse(sa)) });

const server = createIntakeServer({
  store: new FirestoreIntakeStore(getFirestore()),
  tokens: JSON.parse(hashes) as Record<string, string>,
});
const port = Number(process.env.PORT ?? 8787);
server.listen(port, () => console.log(`Campaign intake listening on :${port}`));
