"use client";

import { useEffect, useState } from "react";
import { collection, documentId, getFirestore, limit, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { app } from "@/lib/firebase";
import MetaDraftAction, { metaBusinessSuite } from "./MetaDraftAction";

type PhotoDraft = {
  id: string; digest: string; caption: string; imageBase64: string; imageType: string;
  status: string; postId?: string;
};
const labels: Record<string, string> = {
  private_draft: "Private draft · not sent to Facebook",
  draft: "Awaiting approval in chat", publishing: "Publishing or awaiting confirmation",
  published: "Published", needs_review: "Check the Page before trying again",
};

const metaLabels: Record<string, string> = {
  sending: "Sending an unpublished photo. Check Meta before retrying.",
  unpublished_post: "Meta confirmed it is unpublished. Check Business Suite for review.",
  unpublished_media: "Meta accepted the unpublished photo but did not confirm a reviewable post.",
  needs_review: "Meta outcome uncertain. Check Business Suite before trying again.",
};

export default function PhotoDrafts({ privateOnly = false, handoffsPaused = false }: { privateOnly?: boolean; handoffsPaused?: boolean }) {
  const [drafts, setDrafts] = useState<PhotoDraft[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [metaStatus, setMetaStatus] = useState<Record<string, string>>({});
  const ids = drafts.map(d => d.id).join(",");
  useEffect(() => {
    if (!privateOnly || !ids) return;
    return onSnapshot(
      query(collection(getFirestore(app), "privatePhotoMetaTransfers"), where(documentId(), "in", ids.split(","))),
      snap => setMetaStatus(Object.fromEntries(snap.docs.map(doc => [doc.id, String(doc.data().status ?? "")]))),
      () => setMetaStatus({}),
    );
  }, [privateOnly, ids]);
  useEffect(() => onSnapshot(
    query(collection(getFirestore(app), privateOnly ? "privatePhotoDrafts" : "socialPhotoDrafts"), orderBy("createdAt", "desc"), limit(6)),
    s => { setDrafts(s.docs.map(d => d.data() as PhotoDraft)); setUnavailable(false); },
    () => setUnavailable(true),
  ), [privateOnly]);
  return <section className="rounded-lg border border-zinc-200 bg-white p-4 shadow-sm">
    <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-zinc-500">{privateOnly ? "Private photo drafts" : "Facebook photo promotions"}</h2>
    <p className="text-sm text-zinc-600">{privateOnly ? "Review the saved image and caption here. Meta-ready photos can be sent for review; you publish in Meta Business Suite." : "Organic posts only. Compare the saved image and caption before approving the exact version in chat. This view never publishes."}</p>
    {unavailable ? <p className="mt-3 text-sm text-zinc-500">The private photo queue is not available yet.</p>
      : drafts.length === 0 ? <p className="mt-3 text-sm text-zinc-500">No photo drafts yet.</p>
      : <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{drafts.map(d => {
        const validMedia = ["image/png", "image/jpeg"].includes(d.imageType) && /^[A-Za-z0-9+/]+={0,2}$/.test(d.imageBase64);
        const result = d.postId?.match(/^(\d+)_(\d+)$/);
        return <article key={d.id} className="space-y-2 rounded border border-zinc-200 p-3">
          {validMedia && (
            // The private, bounded data URL is validated by the backend.
            // eslint-disable-next-line @next/next/no-img-element
            <img className="max-h-52 w-full rounded object-contain" src={`data:${d.imageType};base64,${d.imageBase64}`} alt="Saved Facebook promotion preview" />
          )}
          <p className="whitespace-pre-wrap break-words text-sm">{d.caption}</p>
          <p className="text-xs text-zinc-500">Review code: {d.digest.slice(0, 12)} · {labels[d.status] ?? "Unknown"}</p>
          {privateOnly && metaLabels[metaStatus[d.id]] && (
            <p className="text-xs text-zinc-600">{metaLabels[metaStatus[d.id]]}{" "}
              <a className="underline" href="https://business.facebook.com/" target="_blank" rel="noreferrer">Open Meta Business Suite</a>
            </p>
          )}
          {privateOnly && !metaStatus[d.id] && d.status === "private_draft" && (
            <MetaDraftAction key={d.digest} kind="photo" id={d.id} digest={async () => d.digest}
              disabledReason={handoffsPaused ? "Sending to Meta is paused." : !validMedia ? "Image unavailable."
                : /private review only|not a live offer|offer not active/i.test(d.caption)
                  ? "Private review only. Create a separate final image and caption before sending." : undefined} />
          )}
          {privateOnly && metaStatus[d.id] && (
            <a className="inline-block text-sm underline" href={metaBusinessSuite} target="_blank" rel="noreferrer">Review in Meta Business Suite</a>
          )}
          {!privateOnly && result && d.status === "published" && <a className="text-sm underline"
            href={`https://www.facebook.com/${result[1]}/posts/${result[2]}`} target="_blank" rel="noreferrer">Open Facebook post</a>}
        </article>;
      })}</div>}
  </section>;
}
