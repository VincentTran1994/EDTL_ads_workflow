"use client";

import { useState, type ReactNode } from "react";
import { getAuth } from "firebase/auth";
import { app } from "@/lib/firebase";

const endpoint = "https://us-central1-edtl-ads.cloudfunctions.net/campaignMetaDraft";
export const metaBusinessSuite = "https://business.facebook.com/latest/content_calendar?business_id=1505216011478669";

export default function MetaDraftAction({ kind, id, digest, disabledReason, children }: {
  kind: "photo" | "reel"; id: string; digest: () => Promise<string>; disabledReason?: string; children?: ReactNode;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [message, setMessage] = useState("");
  async function send() {
    if (busy || attempted || disabledReason || !confirming) return;
    setBusy(true);
    setAttempted(true);
    try {
      const user = getAuth(app).currentUser;
      if (!user) { setMessage("Sign in again before sending a draft."); setAttempted(false); return; }
      const token = await user.getIdToken();
      const response = await fetch(endpoint + "/dashboard/" + kind, {
        method: "POST", redirect: "error", cache: "no-store",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ id, digest: await digest() }),
      });
      if (response.status === 503 || response.status === 404) {
        setMessage("Meta draft handoff is not available. Nothing was sent."); return;
      }
      if (response.status === 401 || response.status === 403) {
        setMessage("Only the signed-in EDTL owner can approve this draft."); return;
      }
      if (response.status === 409) {
        setMessage("This draft changed, is not eligible, or already has a transfer. Check its status."); return;
      }
      if (!response.ok) throw new Error();
      const result = await response.json();
      setMessage(result.status === "unpublished_post" || result.status === "facebook_draft"
        ? "Meta accepted an unpublished draft. Verify it in Business Suite before publishing."
        : result.status === "unpublished_media"
        ? "Meta accepted the photo but did not confirm a reviewable draft. Check Business Suite."
        : "Transfer not confirmed. Check Business Suite before trying again.");
    } catch {
      setMessage("Handoff not confirmed. Check Business Suite before trying again.");
    } finally { setBusy(false); setConfirming(false); }
  }
  return <div className="mt-3 space-y-2 text-sm">
    {disabledReason ? <p className="text-zinc-600">{disabledReason}</p> :
      !confirming && !attempted && <button type="button" className="rounded border px-3 py-2"
        onClick={() => setConfirming(true)}>Review and send draft to Meta</button>}
    {confirming && <div className="space-y-2 rounded border p-3">
      <p>Send the exact {kind === "photo" ? "image" : "video"} and caption above to the Sevenfold Page as an unpublished draft? Nothing is published or boosted.</p>
      <button type="button" className="rounded bg-zinc-900 px-3 py-2 text-white disabled:opacity-50"
        disabled={busy || attempted} onClick={() => void send()}>{busy ? "Sending…" : "Send unpublished draft"}</button>{" "}
      <button type="button" className="underline" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
    </div>}
    {message && <p role="status">{message}</p>}
    {children}
  </div>;
}
