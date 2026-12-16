"use client";

import { useState } from "react";
import { getAuth } from "firebase/auth";
import { app } from "@/lib/firebase";
import { validatePlaybackUrl } from "@/lib/playback";
import { AUDIENCES, CTA_TYPES, OBJECTIVES, PRODUCTS, PRODUCT_LABELS, TONES, validateBrief } from "@/lib/brief";
import type { CampaignBrief, Product } from "@/lib/brief";
import type { BriefStatus, CampaignBriefRecord } from "@/lib/campaign";
import type { PlannedPost } from "@/lib/types";

const statusStyle: Record<BriefStatus, string> = {
  draft: "bg-amber-100 text-amber-800",
  accepted: "bg-emerald-100 text-emerald-800",
  changes_requested: "bg-blue-100 text-blue-800",
  rejected: "bg-red-100 text-red-800",
};

interface Props {
  briefs: CampaignBriefRecord[];
  posts: PlannedPost[];
  onEdit: (id: string, brief: CampaignBrief) => Promise<unknown>;
  onDecide: (id: string, status: Exclude<BriefStatus, "draft">, note?: string) => Promise<unknown>;
}

export default function Briefs({ briefs, posts, onEdit, onDecide }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = briefs.find((b) => b.id === openId) ?? null;

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4 shadow-sm">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-zinc-500">
        Campaign briefs ({briefs.filter((b) => b.status === "draft").length} awaiting review)
      </h2>
      <p className="mb-3 text-xs text-zinc-500">
        Open a brief to review campaign details, edit the proposal, or request changes. Approving the brief does not send it to Facebook.
      </p>
      {briefs.length === 0 ? (
        <p className="text-sm text-zinc-500">No briefs yet. Assistants submit them through the intake API.</p>
      ) : (
        <ul className="divide-y divide-zinc-100 text-sm">
          {briefs.map((b) => (
            <li key={b.id} className="flex items-center justify-between py-2">
              <button className="text-left underline-offset-2 hover:underline" onClick={() => setOpenId(b.id === openId ? null : b.id)}>
                <strong>{b.brief.audience === "b2b" ? "B2B" : "Retail"}</strong> · {b.brief.objective} · {b.brief.campaignDate}
                <span className="ml-2 text-zinc-500">via {b.source.assistant}</span>
              </button>
              <span className={`rounded px-2 py-0.5 text-xs font-medium ${statusStyle[b.status]}`}>{b.status.replace("_", " ")}</span>
            </li>
          ))}
        </ul>
      )}
      {open && <Detail key={open.id + open.updatedAt} record={open} post={posts.find((p) => p.id === open.postId)} onEdit={onEdit} onDecide={onDecide} />}
    </section>
  );
}

function Detail({ record, post, onEdit, onDecide }: { record: CampaignBriefRecord; post?: PlannedPost } & Pick<Props, "onEdit" | "onDecide">) {
  const b = record.brief;
  const locked = record.status === "accepted" || record.status === "rejected";
  const [f, setF] = useState({
    audience: b.audience, objective: b.objective, tone: b.tone, products: b.products as Product[],
    offer: b.offer ?? "", ctaType: b.cta.type, url: b.cta.destinationUrl ?? "", phone: b.cta.phone ?? "",
    zip: b.geo.zip ?? "", radius: String(b.geo.radiusMiles ?? ""), region: b.geo.region ?? "",
    date: b.campaignDate, daily: String(b.budget?.dailyUsd ?? ""), total: String(b.budget?.totalUsd ?? ""), notes: b.notes ?? "",
  });
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));

  const save = async () => {
    const raw = {
      schemaVersion: 1, audience: f.audience, objective: f.objective, tone: f.tone, products: f.products,
      ...(f.offer ? { offer: f.offer } : {}),
      cta: { type: f.ctaType, ...(f.url ? { destinationUrl: f.url } : {}), ...(f.phone ? { phone: f.phone } : {}) },
      geo: {
        ...(f.zip ? { zip: f.zip } : {}), ...(f.radius ? { radiusMiles: Number(f.radius) } : {}),
        ...(f.region ? { region: f.region } : {}), ...(b.geo.venueTypes ? { venueTypes: b.geo.venueTypes } : {}),
      },
      campaignDate: f.date,
      ...(f.daily || f.total ? { budget: { ...(f.daily ? { dailyUsd: Number(f.daily) } : {}), ...(f.total ? { totalUsd: Number(f.total) } : {}) } } : {}),
      ...(f.notes ? { notes: f.notes } : {}),
    };
    const v = validateBrief(raw);
    if (!v.ok) return setErrors(v.errors);
    setErrors([]);
    setBusy(true);
    try { await onEdit(record.id, v.brief); } finally { setBusy(false); }
  };
  const decide = async (s: Exclude<BriefStatus, "draft">) => {
    if (s === "changes_requested" && !note.trim()) return setErrors(["Add a note describing the changes you want."]);
    setBusy(true);
    try { await onDecide(record.id, s, note.trim() || undefined); } finally { setBusy(false); }
  };

  const input = "w-full rounded border border-zinc-300 px-2 py-1 text-sm disabled:bg-zinc-100";
  return (
    <div className="mt-4 space-y-3 rounded border border-zinc-200 p-4 text-sm">
      <div className="flex flex-wrap gap-x-4 text-xs text-zinc-500">
        <span>ID {record.id}</span>
        <span>Campaign approval: <b>{record.approvals.campaign}</b></span>
        <span>Video / Facebook draft: <b>{record.video ? "ready for review" : post ? post.status.replaceAll("_", " ") : "not started"}</b></span>
        <span>Paid launch: <b>disabled</b></span>
      </div>
      {record.video && <VideoPreview key={record.video.providerVideoId + record.video.updatedAt} video={record.video} campaignId={record.id} />}
      {record.warnings.map((w) => <p key={w} className="rounded bg-amber-50 p-2 text-amber-800">{w}</p>)}

      <div className="grid gap-3 md:grid-cols-3">
        <label>Audience<select disabled={locked} className={input} value={f.audience} onChange={(e) => set("audience", e.target.value as typeof f.audience)}>{AUDIENCES.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label>Objective<select disabled={locked} className={input} value={f.objective} onChange={(e) => set("objective", e.target.value as typeof f.objective)}>{OBJECTIVES.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label>Tone<select disabled={locked} className={input} value={f.tone} onChange={(e) => set("tone", e.target.value as typeof f.tone)}>{TONES.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label>CTA<select disabled={locked} className={input} value={f.ctaType} onChange={(e) => set("ctaType", e.target.value as typeof f.ctaType)}>{CTA_TYPES.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label>Destination URL<input disabled={locked} className={input} value={f.url} onChange={(e) => set("url", e.target.value)} /></label>
        <label>Phone<input disabled={locked} className={input} value={f.phone} onChange={(e) => set("phone", e.target.value)} /></label>
        <label>ZIP<input disabled={locked} className={input} value={f.zip} onChange={(e) => set("zip", e.target.value)} /></label>
        <label>Radius (mi)<input disabled={locked} className={input} value={f.radius} onChange={(e) => set("radius", e.target.value)} /></label>
        <label>Region<input disabled={locked} className={input} value={f.region} onChange={(e) => set("region", e.target.value)} /></label>
        <label>Campaign date<input disabled={locked} className={input} value={f.date} onChange={(e) => set("date", e.target.value)} /></label>
        <label>Daily budget $ (info only)<input disabled={locked} className={input} value={f.daily} onChange={(e) => set("daily", e.target.value)} /></label>
        <label>Total budget $ (info only)<input disabled={locked} className={input} value={f.total} onChange={(e) => set("total", e.target.value)} /></label>
      </div>
      <fieldset className="flex flex-wrap gap-3">
        {PRODUCTS.map((p) => (
          <label key={p} className="flex items-center gap-1">
            <input type="checkbox" disabled={locked} checked={f.products.includes(p)} onChange={(e) => set("products", e.target.checked ? [...f.products, p] : f.products.filter((x) => x !== p))} />
            {PRODUCT_LABELS[p]}
          </label>
        ))}
      </fieldset>
      <label className="block">Offer<input disabled={locked} className={input} value={f.offer} onChange={(e) => set("offer", e.target.value)} /></label>
      <label className="block">Notes<textarea disabled={locked} className={input} rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></label>

      {errors.length > 0 && <ul className="list-disc rounded bg-red-50 p-2 pl-6 text-red-700">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      {record.ownerNote && <p className="text-zinc-600">Last note: {record.ownerNote}</p>}

      {!locked && (
        <div className="space-y-2">
          <textarea className={input} rows={2} placeholder="Note (required when requesting changes)" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <button disabled={busy} className="rounded bg-zinc-700 px-3 py-1 text-white disabled:opacity-50" onClick={save}>Save edits</button>
            <button disabled={busy} className="rounded bg-emerald-600 px-3 py-1 text-white disabled:opacity-50" onClick={() => decide("accepted")}>Accept brief</button>
            <button disabled={busy} className="rounded bg-blue-600 px-3 py-1 text-white disabled:opacity-50" onClick={() => decide("changes_requested")}>Request changes</button>
            <button disabled={busy} className="rounded bg-red-600 px-3 py-1 text-white disabled:opacity-50" onClick={() => decide("rejected")}>Reject</button>
          </div>
        </div>
      )}

      <details>
        <summary className="cursor-pointer text-zinc-500">Audit trail ({record.audit.length})</summary>
        <ul className="mt-1 space-y-0.5 font-mono text-xs">
          {record.audit.map((a, i) => (
            <li key={i}>{new Date(a.at).toLocaleString()} · {a.actor} · {a.action}{a.note ? ` · ${a.note}` : ""}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}

export function VideoPreview({video, campaignId}: {campaignId: string; video: NonNullable<CampaignBriefRecord["video"]>}) {
  const [failed, setFailed] = useState(false);
  let url: string | undefined;
  const [storedUrl, setStoredUrl] = useState("");
  const [loading, setLoading] = useState(false);
  async function openStored() {
    setLoading(true); setFailed(false);
    try {
      const user = getAuth(app).currentUser;
      if (!user) throw new Error();
      const res = await fetch("https://us-central1-edtl-ads.cloudfunctions.net/campaignIntake/dashboard/rendered-video", {
        method:"POST", cache:"no-store", redirect:"error",
        headers:{ Authorization:"Bearer " + await user.getIdToken(), "Content-Type":"application/json" },
        body:JSON.stringify({campaignId}),
      });
      if (!res.ok) throw new Error();
      setStoredUrl((await res.json()).playbackUrl);
    } catch { setFailed(true); } finally { setLoading(false); }
  }
  if (video.provider === "gcs") url = storedUrl;
  else try { url = validatePlaybackUrl(video.playbackUrl); } catch { /* Old storage-only record or unsupported URL. */ }
  return <section className="space-y-2 rounded border p-3">
    <strong>{video.title}</strong>
    <p>{video.caption}</p><p className="text-xs text-zinc-500">{video.script}</p>
    {url && <video controls playsInline preload="none" className="max-h-96 w-full rounded bg-black" src={url} onError={() => setFailed(true)} onLoadedData={() => setFailed(false)} />}
    {video.provider === "gcs" && <button type="button" disabled={loading} onClick={() => void openStored()}>{loading ? "Loading…" : url ? "Refresh private preview" : "Load private preview"}</button>}
    {video.provider === "gcs" && failed && <p role="alert">Private preview unavailable. Try refreshing while signed in.</p>}
    {video.provider !== "gcs" && (!url || failed) && <p role="alert" className="text-sm text-amber-800">Playback unavailable. Ask the Sevenfold assistant to retrieve the existing HeyGen video URL and attach it again; no new generation is needed. Video ID: {video.providerVideoId}</p>}
    <p className="text-xs text-zinc-500">Hosted by HeyGen. Review only — nothing is sent to Facebook.</p>
  </section>;
}
