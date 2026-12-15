"use client";

import { useState, type FormEvent } from "react";
import { useAuth, useDashboardData } from "@/lib/data";
import Briefs from "./Briefs";
import PhotoDrafts from "./PhotoDrafts";
import { metaBusinessSuite } from "./MetaDraftAction";
import { validReelVideoUrl } from "@/lib/meta-reel";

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

  const nextDay = Math.min(90, Math.max(0, ...posts.filter((p) => p.generateVideo).map((p) => p.day)) + 1);
  function addTopic(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    void act(async () => {
      const title = String(fields.get("theme") ?? "").trim();
      const caption = String(fields.get("caption") ?? "").trim();
      if (!title || !caption) throw new Error("Add a Reel title and caption before saving.");
      const url = String(fields.get("videoUrl") ?? "").trim();
      if (!validReelVideoUrl(url)) throw new Error("Use a supported HeyGen video link for automatic Facebook drafting.");
      if (/private review only|not a live offer|offer not active/i.test(caption)) throw new Error("Private-review captions cannot be queued for Facebook.");
      await data.addVideoTopic(title, Number(fields.get("day")), url, caption,
        fields.get("aiGenerated") === "on");
      form.reset();
    });
  }

  const queue = posts.filter((p) => p.status === "awaiting_approval" && !p.generateVideo);
  const facebookDrafts = posts.filter((p) => p.generateVideo &&
    ["planned", "rendering", "video_failed", "awaiting_approval", "facebook_drafting", "facebook_draft", "draft_review"].includes(p.status));
  const waitingBriefs = data.briefs.filter((brief) => brief.status === "draft").length;
  const readyReels = facebookDrafts.filter((post) => post.status === "awaiting_approval" && post.videoUrl && post.caption.trim() &&
    post.metaAutoState === "queued").length;
  const plan = posts.filter((p) => p.horizon <= horizon);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">EDTL Facebook Performance</h1>
          <p className="mt-1 text-sm text-zinc-600">See what was published, how people interacted, and what still needs attention.</p>
          {data.error && <p role="alert" className="text-sm text-red-700">{data.error}</p>}
        </div>
        <button className="text-sm underline" onClick={onSignOut}>Sign out</button>
      </header>

      <nav aria-label="Review desk" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <a className="rounded-lg border bg-white p-3 text-sm hover:border-zinc-500" href="#campaign-intake">
          <strong className="block">Campaign inbox</strong>{waitingBriefs} awaiting review
        </a>
        <a className="rounded-lg border bg-white p-3 text-sm hover:border-zinc-500" href="#facebook-performance">
          <strong className="block">Facebook performance</strong>Views, clicks and interactions
        </a>
        <a className="rounded-lg border bg-white p-3 text-sm hover:border-zinc-500" href="#reel-inbox">
          <strong className="block">Reel drafts</strong>{readyReels} queued for Facebook
        </a>
        <a className="rounded-lg border bg-white p-3 text-sm hover:border-zinc-500" href={metaBusinessSuite} target="_blank" rel="noreferrer">
          <strong className="block">Meta Business Suite ↗</strong>Review and publish Reels
        </a>
      </nav>
      <div id="facebook-performance" className="scroll-mt-4">
      <Card title="Facebook activity">
        <p className="mb-3 text-sm text-zinc-600">Lifetime stats for posts tracked by EDTL. Click counts are events, not a list of people. A dash means Meta did not return a verified value.</p>
        {data.metaReadError ? <p className="text-sm">Facebook activity is not available yet.</p> : data.metaActivity.length === 0
          ? <p className="text-sm text-zinc-600">No Facebook activity recorded yet.</p>
          : <ul className="divide-y text-sm">{data.metaActivity.map(item => (
            <li key={item.kind + item.sourceId} className="space-y-1 py-2">
              <strong>{item.kind === "photo" ? "Photo" : "Reel"}</strong>{" · "}
              {item.status === "published" ? "Published on Facebook" : item.status === "pending_review" ? "Unpublished · review in Meta" : "Check in Meta"}
              {item.syncUnconfirmed && <p className="text-zinc-600">Latest refresh couldn’t confirm status.</p>}
              {item.lastVerifiedAt && <p className="text-zinc-600">Last verified {new Date(item.lastVerifiedAt).toLocaleString()}</p>}
              {item.status === "published" && <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {[["Views", item.views, item.viewsVerifiedAt], ["Unique viewers", item.uniqueViewers, item.uniqueViewersVerifiedAt],
                  ["Post clicks", item.postClicks, item.postClicksVerifiedAt], ["Link clicks", item.linkClicks, item.linkClicksVerifiedAt],
                  ["Reactions", item.reactions, item.reactionsVerifiedAt], ["Comments", item.comments, item.commentsVerifiedAt]].map(([label, value, checked]) =>
                    <div className="rounded border bg-zinc-50 p-2" key={String(label)}
                      title={typeof checked === "number" ? "Metric checked " + new Date(checked).toLocaleString() : "No verified metric timestamp"}>
                      <dt className="text-xs text-zinc-600">{label}</dt><dd className="text-lg font-semibold">{value ?? "—"}</dd>
                    </div>)}
              </dl>}
            </li>
          ))}</ul>}
      </Card>
      </div>
      <Card title="Leads and follow-up">
        <p className="text-sm text-zinc-600">Lead forms, customer contact details, and outreach history are not synced here yet. Facebook views and clicks do not count as leads or contacts reached out to.</p>
        <a className="mt-2 inline-block text-sm underline" target="_blank" rel="noreferrer"
          href="https://business.facebook.com/latest/leads_center?business_id=1505216011478669&asset_id=1502064836325065">Open the Sevenfold Leads Center ↗</a>
      </Card>
      <div id="campaign-intake" className="scroll-mt-4">
        <Briefs briefs={data.briefs} posts={posts} onEdit={data.editBrief} onDecide={data.decideBrief} />
      </div>
      <details id="photo-inbox" className="scroll-mt-4 rounded border bg-white p-3">
        <summary className="cursor-pointer text-sm font-medium">Photo tools and draft history</summary>
        <div className="mt-3"><PhotoDrafts privateOnly paused={settings.killSwitch} /></div>
      </details>

      {actionError && <p role="alert" className="text-sm text-red-700">{actionError}</p>}
      <div id="save-reel" className="scroll-mt-4">
      <Card title="Save a Reel draft">
        <p className="mb-3 text-sm text-zinc-600">Save a finished video and caption to queue an unpublished Facebook draft. This will not publish it.</p>
        <form onSubmit={addTopic} className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex min-w-52 flex-1 flex-col gap-1">
            Reel title
            <input name="theme" required maxLength={160} className="rounded border border-zinc-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1">
            Campaign day
            <input key={nextDay} name="day" type="number" min={1} max={90} required defaultValue={nextDay}
              className="w-28 rounded border border-zinc-300 px-3 py-2" />
          </label>
          <label className="flex min-w-52 flex-1 flex-col gap-1">
            Finished video URL (public HTTPS)
            <input name="videoUrl" type="url" required className="rounded border border-zinc-300 px-3 py-2" />
          </label>
          <label className="flex min-w-52 flex-1 flex-col gap-1">
            Caption
            <input name="caption" required maxLength={1000} className="rounded border border-zinc-300 px-3 py-2" />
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

      </div>
      <div id="reel-inbox" className="scroll-mt-4">
      <Card title={`Review Reel drafts (${facebookDrafts.length})`}>
        <a className="mb-3 inline-block text-sm underline" href="#save-reel">Add a finished Reel</a>
        {facebookDrafts.length === 0 ? <p className="text-sm text-zinc-500">No Reel drafts yet.</p> :
          <ul className="space-y-4">{facebookDrafts.map((p) => <li key={p.id} className="rounded border border-zinc-200 p-3 text-sm">
            <div className="flex items-center justify-between gap-2"><strong>{p.theme}</strong><Badge value={p.status} /></div>
            <p className="mt-2">{p.caption}</p>
            {p.videoUrl && <video className="mt-3 max-h-72 w-full rounded bg-zinc-900" controls playsInline preload="metadata" src={p.videoUrl} />}
            {p.facebookVideoId && <p className="mt-2 text-xs text-zinc-600">Facebook video ID: {p.facebookVideoId}</p>}
            {p.metaAutoState === "queued" && <p className="mt-2">Queued for Facebook draft transfer.</p>}
            {p.status === "awaiting_approval" && p.videoUrl && !p.metaAutoState && <p className="mt-2">Saved before automatic forwarding. Save a new final version to queue it.</p>}
            {p.status === "planned" && <p className="mt-2">Waiting for a finished video. Save the finished video and caption as a Reel draft before sending.</p>}
            {p.status === "facebook_drafting" && <p className="mt-2">Sending or awaiting confirmation. Check Meta before retrying.</p>}
            {p.status === "facebook_draft" && <p className="mt-2">Meta accepted the handoff. Verify the unpublished draft and publish manually in <a className="underline" href={metaBusinessSuite} target="_blank" rel="noreferrer">Meta Business Suite</a>.</p>}
            {p.status === "draft_review" && <p className="mt-2 text-red-700">Draft submission needs manual review in Meta before retrying.</p>}
          </li>)}</ul>}
      </Card>

      </div>

      {queue.length > 0 && (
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
      )}

      <details className="space-y-3 rounded-lg border bg-white p-4">
        <summary className="cursor-pointer text-sm font-medium">Campaign planning and diagnostics</summary>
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
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={busy} checked={settings.killSwitch}
          onChange={(event) => void act(() => data.saveSettings({ ...settings, killSwitch: event.target.checked }))} />
        Pause external sends and scheduled work
      </label>
      </details>
    </div>
  );
}
