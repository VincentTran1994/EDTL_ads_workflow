"use client";

import { useState, type FormEvent } from "react";
import type { Settings } from "@/lib/types";
import { useAuth, useDashboardData } from "@/lib/data";
import Briefs from "./Briefs";
import PhotoDrafts from "./PhotoDrafts";
import MetaDraftAction, { metaBusinessSuite } from "./MetaDraftAction";
import { reelApprovalText, validReelVideoUrl } from "@/lib/meta-reel";

const badge: Record<string, string> = {
  planned: "bg-zinc-200 text-zinc-800",
  rendering: "bg-violet-100 text-violet-800",
  facebook_drafting: "bg-violet-100 text-violet-800",
  facebook_draft: "bg-amber-100 text-amber-800",
  draft_review: "bg-red-100 text-red-800",
  video_failed: "bg-red-100 text-red-800",
  awaiting_approval: "bg-amber-100 text-amber-800",
  approved: "bg-emerald-100 text-emerald-800",
  posted: "bg-blue-100 text-blue-800",
  rejected: "bg-red-100 text-red-800",
  ok: "bg-emerald-100 text-emerald-800",
  failed: "bg-red-100 text-red-800",
  skipped: "bg-zinc-200 text-zinc-800",
};

function Badge({ value }: { value: string }) {
  return <span className={`rounded px-2 py-0.5 text-xs font-medium ${badge[value] ?? ""}`}>{value.replaceAll("_", " ")}</span>;
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4 shadow-sm">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-zinc-500">{title}</h2>
      {children}
    </section>
  );
}

export default function Dashboard() {
  const auth = useAuth();

  if (!auth.ready) return <p className="p-6 text-sm text-zinc-500">Loading…</p>;
  if (!auth.user) {
    return (
      <div className="mx-auto max-w-sm space-y-4 p-10 text-center">
        <h1 className="text-2xl font-bold">EDTL Ads Workflow</h1>
        <button className="rounded bg-zinc-900 px-4 py-2 text-white" onClick={() => auth.signIn()}>Sign in with Google</button>
      </div>
    );
  }
  if (!auth.isOwner) {
    return (
      <div className="mx-auto max-w-sm space-y-4 p-10 text-center">
        <p className="text-sm">{auth.user.email} does not have access.</p>
        <button className="rounded bg-zinc-900 px-4 py-2 text-white" onClick={() => auth.signOut()}>Sign out</button>
      </div>
    );
  }
  return <Panels onSignOut={() => auth.signOut()} />;
}

function Panels({ onSignOut }: { onSignOut: () => void }) {
  const data = useDashboardData(true);
  const { settings, posts, logs } = data;
  const [horizon, setHorizon] = useState<30 | 60 | 90>(30);
  const [actionError, setActionError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function act(action: () => Promise<unknown>) {
    setActionError(undefined);
    setBusy(true);
    try {
      await action();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "The change could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  const setSettings = (s: Settings) => void act(() => data.saveSettings(s));
  const nextDay = Math.min(90, Math.max(0, ...posts.filter((p) => p.generateVideo).map((p) => p.day)) + 1);
  function addTopic(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    void act(async () => {
      await data.addVideoTopic(String(fields.get("theme") ?? ""), Number(fields.get("day")),
        String(fields.get("videoUrl") ?? "").trim() || undefined,
        String(fields.get("caption") ?? "").trim() || undefined,
        fields.get("aiGenerated") === "on");
      form.reset();
    });
  }

  const queue = posts.filter((p) => p.status === "awaiting_approval" && !p.generateVideo);
  const facebookDrafts = posts.filter((p) => p.generateVideo &&
    ["planned", "rendering", "video_failed", "awaiting_approval", "facebook_drafting", "facebook_draft", "draft_review"].includes(p.status));
  const plan = posts.filter((p) => p.horizon <= horizon);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">EDTL Ads Workflow</h1>
          <p className="text-sm text-zinc-500">
            Live from Firestore. {data.error && <span className="text-red-600">{data.error}</span>}{" "}
            <button className="underline" onClick={onSignOut}>Sign out</button>
          </p>
        </div>
        <div className="flex gap-2">
          <span className={`rounded px-3 py-1 text-sm font-medium ${settings.killSwitch ? "bg-red-600 text-white" : "bg-emerald-600 text-white"}`}>
            {settings.killSwitch ? "Handoffs paused" : "Kill switch off"}
          </span>
          <span className={`rounded px-3 py-1 text-sm font-medium ${settings.dryRun ? "bg-amber-500 text-white" : "bg-blue-600 text-white"}`}>
            {settings.dryRun ? "Video worker: dry-run" : "Video worker: live mode"}
          </span>
          <a href="#worker-settings" className="self-center text-sm underline">Worker settings</a>
        </div>
      </header>
      <PhotoDrafts privateOnly />

      {actionError && <p role="alert" className="text-sm text-red-700">{actionError}</p>}
      <Card title="Save a Reel draft">
        <p className="mb-3 text-sm text-zinc-600">Save a topic for the video worker or attach a finished video and caption. Saving does not send to Meta. When the video is ready, review it below and approve the handoff separately.</p>
        <form onSubmit={addTopic} className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex min-w-52 flex-1 flex-col gap-1">
            Video topic
            <input name="theme" required maxLength={160} className="rounded border border-zinc-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1">
            Campaign day
            <input key={nextDay} name="day" type="number" min={1} max={90} required defaultValue={nextDay}
              className="w-28 rounded border border-zinc-300 px-3 py-2" />
          </label>
          <label className="flex min-w-52 flex-1 flex-col gap-1">
            Finished video URL (optional, public HTTPS)
            <input name="videoUrl" type="url" className="rounded border border-zinc-300 px-3 py-2" />
          </label>
          <label className="flex min-w-52 flex-1 flex-col gap-1">
            Caption (required with a video URL)
            <input name="caption" maxLength={1000} className="rounded border border-zinc-300 px-3 py-2" />
          </label>
          <label className="flex items-center gap-2">
            <input name="aiGenerated" type="checkbox" />
            Attached video was AI generated
          </label>
          <button disabled={busy} className="rounded bg-zinc-900 px-3 py-2 text-white disabled:opacity-50">
            Save Reel draft
          </button>
        </form>
      </Card>

      <Card title={`Review Reel drafts (${facebookDrafts.length})`}>
        {facebookDrafts.length === 0 ? <p className="text-sm text-zinc-500">No videos queued for Facebook yet.</p> :
          <ul className="space-y-4">{facebookDrafts.map((p) => <li key={p.id} className="rounded border border-zinc-200 p-3 text-sm">
            <div className="flex items-center justify-between gap-2"><strong>{p.theme}</strong><Badge value={p.status} /></div>
            <p className="mt-2">{p.caption}</p>
            {p.videoUrl && <video className="mt-3 max-h-72 w-full rounded bg-zinc-900" controls playsInline preload="metadata" src={p.videoUrl} />}
            {p.facebookVideoId && <p className="mt-2 text-xs text-zinc-600">Facebook video ID: {p.facebookVideoId}</p>}
            {p.status === "awaiting_approval" && p.videoUrl && (
              <MetaDraftAction key={reelApprovalText(p)} kind="reel" id={p.id}
                digest={async () => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",
                  new TextEncoder().encode(reelApprovalText(p))))).map(b => b.toString(16).padStart(2, "0")).join("")}
                disabledReason={settings.killSwitch ? "Handoffs are paused in Worker settings."
                  : !p.caption.trim() ? "Add a final caption before sending."
                  : /private review only|not a live offer|offer not active/i.test(p.caption) ? "Private review only. Save a final version before sending."
                  : !validReelVideoUrl(p.videoUrl) ? "This video source is not supported for automatic handoff. Upload the finished video in Meta Business Suite." : undefined} />
            )}
            {p.status === "planned" && <p className="mt-2">Waiting for a finished video. {settings.dryRun ? "The worker is in dry-run and will not render." : "The worker must be configured to render this video."}</p>}
            {p.status === "facebook_drafting" && <p className="mt-2">Sending or awaiting confirmation. Check Meta before retrying.</p>}
            {p.status === "facebook_draft" && <p className="mt-2">Meta accepted the handoff. Verify the unpublished draft and publish manually in <a className="underline" href={metaBusinessSuite} target="_blank" rel="noreferrer">Meta Business Suite</a>.</p>}
            {p.status === "draft_review" && <p className="mt-2 text-red-700">Draft submission needs manual review in Meta before retrying.</p>}
          </li>)}</ul>}
      </Card>

      <div id="worker-settings" className="grid scroll-mt-4 gap-4 md:grid-cols-3">
        <Card title="Worker settings">
          <div className="space-y-3 text-sm">
            <label className="flex items-center justify-between">
              Video worker dry-run
              <input type="checkbox" disabled={busy} checked={settings.dryRun} onChange={(e) => setSettings({ ...settings, dryRun: e.target.checked })} />
            </label>
            <label className="flex items-center justify-between">
              Pause external work (kill switch)
              <input type="checkbox" disabled={busy} checked={settings.killSwitch} onChange={(e) => setSettings({ ...settings, killSwitch: e.target.checked })} />
            </label>
            <p className="text-xs text-zinc-600">Dry-run only affects the scheduled video worker. It does not send drafts. Manual Meta handoffs require separate approval and respect the kill switch.</p>
            <label className="flex items-center justify-between">
              Planned daily ad budget ($)
              <input type="number" min={0} disabled={busy} className="w-24 rounded border px-2 py-1" value={settings.dailyBudgetUsd} onChange={(e) => setSettings({ ...settings, dailyBudgetUsd: Number(e.target.value) })} />
            </label>
            <label className="flex items-center justify-between">
              Planned monthly video budget ($)
              <input type="number" min={0} disabled={busy} className="w-24 rounded border px-2 py-1" value={settings.monthlyVideoBudgetUsd} onChange={(e) => setSettings({ ...settings, monthlyVideoBudgetUsd: Number(e.target.value) })} />
            </label>
          </div>
        </Card>

        <div className="md:col-span-2">
          <Card title={`Approval queue (${queue.length})`}>
            {queue.length === 0 ? (
              <p className="text-sm text-zinc-500">Nothing waiting for approval.</p>
            ) : (
              <ul className="space-y-3">
                {queue.map((p) => (
                  <li key={p.id} className="rounded border border-zinc-200 p-3 text-sm">
                    <div className="flex items-center justify-between">
                      <strong>Day {p.day}: {p.theme}</strong>
                      <span className="text-zinc-500">{p.platforms.join(", ")}</span>
                    </div>
                    <p className="mt-1 text-zinc-700">&ldquo;{p.hook}&rdquo;</p>
                    <p className="text-zinc-500">{p.caption}</p>
                    <p className="mt-1 text-zinc-700">{p.script}</p>
                    {p.videoUrl && <video className="mt-3 max-h-72 w-full rounded bg-zinc-900" controls playsInline
                      aria-label={`Preview for ${p.theme}`} preload="metadata" src={p.videoUrl} />}
                    <div className="mt-3 flex flex-wrap items-end gap-2">
                      <button disabled={busy}
                        className="rounded bg-emerald-700 px-3 py-1 text-white disabled:opacity-50"
                        onClick={() => void act(() => data.reviewPost(p, "approved"))}>Approve</button>
                      <button type="button" disabled={busy} className="rounded bg-red-700 px-3 py-1 text-white disabled:opacity-50"
                        onClick={() => void act(() => data.reviewPost(p, "rejected"))}>Reject</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <Briefs briefs={data.briefs} posts={posts} onEdit={data.editBrief} onDecide={data.decideBrief} />

      {posts.length === 0 && (
        <Card title="No plan yet">
          <button className="rounded bg-zinc-900 px-3 py-1 text-sm text-white" disabled={busy} onClick={() => void act(data.seedSamplePlan)}>Load sample plan</button>
        </Card>
      )}

      <Card title="Campaign plan">
        <div className="mb-3 flex gap-2">
          {([30, 60, 90] as const).map((h) => (
            <button key={h} onClick={() => setHorizon(h)} className={`rounded px-3 py-1 text-sm ${horizon === h ? "bg-zinc-900 text-white" : "bg-zinc-100"}`}>
              {h}-day
            </button>
          ))}
        </div>
        <table className="w-full text-left text-sm">
          <thead className="text-zinc-500">
            <tr><th className="py-1">Day</th><th>Theme</th><th>Hook</th><th>Platforms</th><th>Status</th></tr>
          </thead>
          <tbody>
            {plan.map((p) => (
              <tr key={p.id} className="border-t border-zinc-100">
                <td className="py-2">{p.day}</td><td>{p.theme}</td><td>{p.hook}</td>
                <td>{p.platforms.join(", ")}</td>
                <td>
                  <Badge value={p.status} />
                  {p.facebookVideoId && <p className="mt-1 text-xs text-zinc-600">Facebook ID {p.facebookVideoId}</p>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card title="Recent logs">
        <ul className="space-y-1 font-mono text-xs">
          {logs.map((l) => (
            <li key={l.id} className="flex items-center gap-2">
              <Badge value={l.status} />
              <span className="text-zinc-500">{l.step}</span>
              <span>{l.message}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
