"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { collection, documentId, getFirestore, limit, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { app } from "@/lib/firebase";
import { metaBusinessSuite } from "./MetaDraftAction";

type PhotoDraft = {
  id: string; digest: string; caption: string; imageBase64: string; imageType: string;
  status: string; postId?: string; publicationIntent?: "owner_approval";
};
const labels: Record<string, string> = {
  private_draft: "Private draft · not sent to Facebook",
  draft: "Awaiting approval in chat", publishing: "Publishing or awaiting confirmation",
  published: "Published", needs_review: "Check the Page before trying again",
};

type PhotoTransfer = { status: string; postId?: string };
const photoEndpoint = "https://us-central1-edtl-ads.cloudfunctions.net/campaignMetaDraft/dashboard/photo";
const metaLabels: Record<string, string> = {
  publishing_public: "Approved in EDTL. Waiting for Meta to confirm the public post.",
  published: "Published on Facebook.",
  publish_uncertain: "Publication could not be confirmed. Check Facebook before trying again.",
  sending: "Sending an unpublished photo. Check Meta before retrying.",
  unpublished_post: "Meta confirmed it is unpublished. Check Business Suite for review.",
  unpublished_media: "Meta accepted the unpublished photo but did not confirm a reviewable post.",
  needs_review: "Meta outcome uncertain. Check Business Suite before trying again.",
};

export default function PhotoDrafts({ privateOnly = false, paused = false }: { privateOnly?: boolean; paused?: boolean }) {
  const [drafts, setDrafts] = useState<PhotoDraft[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [metaStatus, setMetaStatus] = useState<Record<string, PhotoTransfer>>({});
  const ids = drafts.map(d => d.id).join(",");
  useEffect(() => {
    if (!privateOnly || !ids) return;
    return onSnapshot(
      query(collection(getFirestore(app), "privatePhotoMetaTransfers"), where(documentId(), "in", ids.split(","))),
      snap => setMetaStatus(Object.fromEntries(snap.docs.map(doc => [doc.id, doc.data() as PhotoTransfer]))),
      () => setMetaStatus({}),
    );
  }, [privateOnly, ids]);
  useEffect(() => onSnapshot(
    query(collection(getFirestore(app), privateOnly ? "privatePhotoDrafts" : "socialPhotoDrafts"), orderBy("createdAt", "desc"), limit(6)),
    s => { setDrafts(s.docs.map(d => d.data() as PhotoDraft)); setUnavailable(false); },
    () => setUnavailable(true),
  ), [privateOnly]);
  return <section className="rounded-lg border border-zinc-200 bg-white p-4 shadow-sm">
    <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-zinc-500">{privateOnly ? "Photo drafts" : "Facebook photo promotions"}</h2>
    <p className="text-sm text-zinc-600">{privateOnly ? "Save a photo and caption here. Only explicit EDTL approval can submit it as an unpublished draft. Final publishing is in Meta." : "Organic posts only. Compare the saved image and caption before approving it in EDTL. This view never publishes."}</p>
    {privateOnly && <SavePhoto />}
    {unavailable ? <p className="mt-3 text-sm text-zinc-500">The private photo queue is not available yet.</p>
      : drafts.length === 0 ? <p className="mt-3 text-sm text-zinc-500">No photo drafts yet.</p>
      : <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{drafts.map(d => {
        const validMedia = ["image/png", "image/jpeg"].includes(d.imageType) && /^[A-Za-z0-9+/]+={0,2}$/.test(d.imageBase64);
        const transfer = metaStatus[d.id];
        const finalDraft = d.publicationIntent === "owner_approval";
        const blocked = /private review only|private preview|not a live offer|offer not active|diagnostic only|do not publish/i.test(d.caption);
        const result = (transfer?.postId ?? d.postId)?.match(/^(\d+)_(\d+)$/);
        return <article key={d.id} className="space-y-2 rounded border border-zinc-200 p-3">
          {validMedia && (
            // The private, bounded data URL is validated by the backend.
            // eslint-disable-next-line @next/next/no-img-element
            <img className="max-h-52 w-full rounded object-contain" src={`data:${d.imageType};base64,${d.imageBase64}`} alt="Saved Facebook promotion preview" />
          )}
          <p className="whitespace-pre-wrap break-words text-sm">{d.caption}</p>
          <p className="text-xs text-zinc-500">
            {transfer ? metaLabels[transfer.status] ?? "Check Facebook for status." : finalDraft && !blocked ? "Awaiting EDTL approval" : labels[d.status] ?? "Unknown"}
          </p>
          {privateOnly && !transfer && finalDraft && validMedia && !blocked &&
            <PublishPhoto key={d.digest} draft={d} paused={paused} />}
          {result && (transfer?.status === "published" || (!privateOnly && d.status === "published")) &&
            <a className="text-sm underline" href={`https://www.facebook.com/${result[1]}/posts/${result[2]}`}
              target="_blank" rel="noreferrer">Open Facebook post</a>}
          {transfer && transfer.status !== "published" && (
            <a className="inline-block text-sm underline" href={metaBusinessSuite} target="_blank" rel="noreferrer">Check Meta Business Suite</a>
          )}
        </article>;
      })}</div>}
  </section>;
}

async function photoRequest(path: "draft" | "handoff", body: object) {
  const user = getAuth(app).currentUser;
  if (!user) throw new Error("Sign in again.");
  const token = await user.getIdToken();
  return fetch((path === "handoff" ? photoEndpoint : photoEndpoint + "/" + path), { method: "POST", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify(body) });
}

function SavePhoto() {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (lock.current) return;
    const form = e.currentTarget;
    const fields = new FormData(form);
    const image = fields.get("photo"), caption = String(fields.get("caption") ?? "").trim();
    const mode = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    if (!(image instanceof File) || !["image/jpeg", "image/png"].includes(image.type) ||
        image.size < 16 || image.size > 512 * 1024 || !caption) {
      setMessage("Choose a PNG or JPEG up to 512 KB and enter a caption."); return;
    }
    lock.current = true; setBusy(true); setMessage("");
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error());
        reader.readAsDataURL(image);
      });
      const response = await photoRequest("draft", { id: crypto.randomUUID(), caption, imageType: image.type,
        imageBase64: dataUrl.slice(dataUrl.indexOf(",") + 1), ...(mode === "review" ? { destination: "facebook_photo" } : {}) });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        setMessage(typeof data?.error === "string" ? data.error : "The draft could not be confirmed. Check the photo list.");
        return;
      }
      form.reset(); setMessage(mode === "review" ? "Saved for EDTL approval. Nothing was posted." : "Saved privately. Nothing was posted.");
    } catch { setMessage("The draft could not be confirmed. Check the photo list before saving again."); }
    finally { lock.current = false; setBusy(false); }
  }
  return <details className="my-3 rounded border p-3">
    <summary className="cursor-pointer font-medium">Add a photo draft</summary>
    <form onSubmit={save} className="mt-3 space-y-3 text-sm">
      <label className="block">Photo <span className="text-zinc-500">(PNG or JPEG, up to 512 KB)</span>
        <input type="file" name="photo" accept="image/png,image/jpeg" required className="block w-full" />
      </label>
      <label className="block">Caption
        <textarea name="caption" maxLength={2200} required rows={3} className="block w-full rounded border p-2" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} value="private" className="rounded border px-3 py-2">Save private draft</button>
        <button disabled={busy} value="review" className="rounded bg-zinc-900 px-3 py-2 text-white">Save for approval</button>
      </div>
      {message && <p role="status">{message}</p>}
    </form>
  </details>;
}

function PublishPhoto({ draft, paused }: { draft: PhotoDraft; paused: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function publish() {
    if (!confirm || paused || lock.current) return;
    lock.current = true; setBusy(true); setMessage("");
    try {
      const r = await photoRequest("handoff", { id: draft.id, digest: draft.digest });
      const result = await r.json().catch(() => null);
      if (r.status === 401 || r.status === 403 || r.status === 503) {
        setMessage(result?.error ?? "Draft handoff is unavailable. Nothing was sent.");
        lock.current = false; return;
      }
      setConfirm(false);
      setMessage(r.ok && result?.status === "unpublished_post" ? "Meta accepted an unpublished post. Verify it in Business Suite."
        : "Reviewable draft not confirmed. Check Meta Business Suite before trying again.");
    } catch { setConfirm(false); setMessage("Reviewable draft not confirmed. Check Meta Business Suite before trying again."); }
    finally { setBusy(false); }
  }
  if (paused) return <p className="text-sm text-zinc-600">Facebook draft handoff is paused.</p>;
  return <div className="space-y-2 text-sm">
    {!confirm && !message && <button type="button" className="rounded border px-3 py-2" onClick={() => setConfirm(true)}>Review before sending</button>}
    {confirm && <div className="space-y-2 rounded border p-3">
      <p>Send this exact photo and caption as an unpublished draft. Only you can publish it in Meta Business Suite.</p>
      <button type="button" className="rounded bg-zinc-900 px-3 py-2 text-white" disabled={busy} onClick={() => void publish()}>
        {busy ? "Sending…" : "Approve & send draft"}
      </button>{" "}
      <button type="button" className="underline" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
    </div>}
    {message && <p role="status">{message}</p>}
  </div>;
}
