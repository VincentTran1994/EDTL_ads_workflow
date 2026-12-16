import type { MetaHealth } from "./meta-health";
export type PlanHorizon = 30 | 60 | 90;
export type Platform = "facebook" | "instagram" | "tiktok";
export type RunStep = "plan" | "script" | "video" | "approval" | "post" | "cleanup";
export type RunStatus = "ok" | "failed" | "skipped";

export interface Settings {
  dryRun: boolean;
  killSwitch: boolean;
  dailyBudgetUsd: number;
  monthlyVideoBudgetUsd: number;
}

export const DEFAULT_SETTINGS: Settings = {
  dryRun: true,
  killSwitch: false,
  dailyBudgetUsd: 0,
  monthlyVideoBudgetUsd: 30,
};

export interface PlannedPost {
  metaAutoState?: "queued" | "processed";
  id: string;
  horizon: PlanHorizon;
  day: number;
  theme: string;
  hook: string;
  script: string;
  caption: string;
  videoUrl?: string;
  storedVideo?: { objectName: string; generation: string };
  briefId?: string;
  postedTo?: string[];
  platforms: Platform[];
  status: "planned" | "rendering" | "awaiting_approval" | "facebook_drafting" | "facebook_draft" | "approved" | "posted" | "rejected" | "video_failed" | "draft_review";
  generateVideo?: boolean;
  manualMetaHandoff?: boolean;
  renderRequestedAt?: number;
  heygenVideoId?: string;
  facebookVideoId?: string;
  aiGenerated?: boolean;
}

export interface LogRecord {
  id: string;
  runId: string;
  step: RunStep;
  status: RunStatus;
  message: string;
  createdAt: number;
  expiresAt: number;
}

export interface MetaActivity {
  sourceId: string;
  kind: "photo" | "reel" | "connection";
  credentialHealth?: MetaHealth;
  updatedAt?: number;
  status: "pending_review" | "published" | "needs_attention";
  lastVerifiedAt?: number;
  syncUnconfirmed?: boolean;
  reactions?: number;
  comments?: number;
}
