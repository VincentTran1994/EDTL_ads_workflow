import type { LogRecord, PlannedPost } from "./types";

const now = Date.now();
const H = 3600 * 1000;

export const SAMPLE_POSTS: PlannedPost[] = [
  { id: "p1", horizon: 30, day: 1, theme: "Introduce EDTL", hook: "Stop losing hours to manual work", script: "Short intro script (sample).", caption: "Meet EDTL Enterprise.", platforms: ["facebook", "instagram"], status: "awaiting_approval" },
  { id: "p2", horizon: 30, day: 2, theme: "Customer pain point", hook: "Here is why most teams stall", script: "Pain point script (sample).", caption: "Sound familiar?", platforms: ["facebook", "tiktok"], status: "awaiting_approval" },
  { id: "p3", horizon: 30, day: 3, theme: "Social proof", hook: "What our clients say", script: "Testimonial script (sample).", caption: "Real results.", platforms: ["facebook"], status: "planned" },
  { id: "p4", horizon: 60, day: 31, theme: "Offer", hook: "A limited offer for new clients", script: "Offer script (sample).", caption: "Learn more at edtlenterprise.com", platforms: ["facebook", "instagram", "tiktok"], status: "planned" },
  { id: "p5", horizon: 90, day: 61, theme: "Retargeting", hook: "Still thinking it over?", script: "Retargeting script (sample).", caption: "Come back and see.", platforms: ["facebook"], status: "planned" },
];

const mk = (i: number, step: LogRecord["step"], status: LogRecord["status"], message: string, hoursAgo: number): LogRecord => ({
  id: `l${i}`, runId: "run-sample", step, status, message,
  createdAt: now - hoursAgo * H,
  expiresAt: now + (status === "failed" ? 90 : 30) * 24 * H,
});

export const SAMPLE_LOGS: LogRecord[] = [
  mk(1, "plan", "ok", "[dry-run] 30-day plan loaded", 2),
  mk(2, "approval", "ok", "[dry-run] Post p1 queued for approval", 2),
  mk(3, "video", "failed", "HeyGen: API key not configured (sample error)", 1.5),
  mk(4, "cleanup", "ok", "Deleted 0 expired log records", 1),
];
