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
  id: string;
  horizon: PlanHorizon;
  day: number;
  theme: string;
  hook: string;
  script: string;
  caption: string;
  platforms: Platform[];
  status: "planned" | "rendering" | "awaiting_approval" | "approved" | "publishing" | "posted" | "rejected" | "video_failed" | "publish_review";
  generateVideo?: boolean;
  renderRequestedAt?: number;
  heygenVideoId?: string;
  videoUrl?: string;
  publishAt?: number;
  facebookVideoId?: string;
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
