"use client";

import { useState } from "react";
import { DEFAULT_SETTINGS } from "@/lib/types";
import type { PlannedPost, Settings } from "@/lib/types";
import { SAMPLE_LOGS, SAMPLE_POSTS } from "@/lib/sample-data";

const badge: Record<string, string> = {
  planned: "bg-zinc-200 text-zinc-800",
  awaiting_approval: "bg-amber-100 text-amber-800",
  approved: "bg-emerald-100 text-emerald-800",
  posted: "bg-blue-100 text-blue-800",
  rejected: "bg-red-100 text-red-800",
  ok: "bg-emerald-100 text-emerald-800",
  failed: "bg-red-100 text-red-800",
  skipped: "bg-zinc-200 text-zinc-800",
};

function Badge({ value }: { value: string }) {
  return <span className={`rounded px-2 py-0.5 text-xs font-medium ${badge[value] ?? ""}`}>{value.replace("_", " ")}</span>;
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
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [posts, setPosts] = useState<PlannedPost[]>(SAMPLE_POSTS);
  const [horizon, setHorizon] = useState<30 | 60 | 90>(30);

  const setStatus = (id: string, status: PlannedPost["status"]) =>
    setPosts((ps) => ps.map((p) => (p.id === id ? { ...p, status } : p)));

  const queue = posts.filter((p) => p.status === "awaiting_approval");
  const plan = posts.filter((p) => p.horizon <= horizon);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">EDTL Ads Workflow</h1>
          <p className="text-sm text-zinc-500">Sample data. Not connected to Firestore yet.</p>
        </div>
        <div className="flex gap-2">
          <span className={`rounded px-3 py-1 text-sm font-medium ${settings.killSwitch ? "bg-red-600 text-white" : "bg-emerald-600 text-white"}`}>
            {settings.killSwitch ? "KILL SWITCH ON" : "Running"}
          </span>
          <span className={`rounded px-3 py-1 text-sm font-medium ${settings.dryRun ? "bg-amber-500 text-white" : "bg-blue-600 text-white"}`}>
            {settings.dryRun ? "Dry-run" : "LIVE"}
          </span>
        </div>
      </header>

      <div className="grid gap-4 md:grid-cols-3">
        <Card title="Settings">
          <div className="space-y-3 text-sm">
            <label className="flex items-center justify-between">
              Dry-run
              <input type="checkbox" checked={settings.dryRun} onChange={(e) => setSettings({ ...settings, dryRun: e.target.checked })} />
            </label>
            <label className="flex items-center justify-between">
              Kill switch
              <input type="checkbox" checked={settings.killSwitch} onChange={(e) => setSettings({ ...settings, killSwitch: e.target.checked })} />
            </label>
            <label className="flex items-center justify-between">
              Daily ad budget ($)
              <input type="number" min={0} className="w-24 rounded border px-2 py-1" value={settings.dailyBudgetUsd} onChange={(e) => setSettings({ ...settings, dailyBudgetUsd: Number(e.target.value) })} />
            </label>
            <label className="flex items-center justify-between">
              Monthly video cap ($)
              <input type="number" min={0} className="w-24 rounded border px-2 py-1" value={settings.monthlyVideoBudgetUsd} onChange={(e) => setSettings({ ...settings, monthlyVideoBudgetUsd: Number(e.target.value) })} />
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
                    <div className="mt-2 flex gap-2">
                      <button className="rounded bg-emerald-600 px-3 py-1 text-white" onClick={() => setStatus(p.id, "approved")}>Approve</button>
                      <button className="rounded bg-red-600 px-3 py-1 text-white" onClick={() => setStatus(p.id, "rejected")}>Reject</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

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
                <td>{p.platforms.join(", ")}</td><td><Badge value={p.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card title="Recent logs">
        <ul className="space-y-1 font-mono text-xs">
          {SAMPLE_LOGS.map((l) => (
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
