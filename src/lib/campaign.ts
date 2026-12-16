import type { CampaignBrief } from "./brief.ts";

export type BriefStatus = "draft" | "accepted" | "changes_requested" | "rejected";

export type AuditAction =
  | "created"
  | "edited"
  | "accepted"
  | "changes_requested"
  | "rejected"
  | "converted_to_post"
  | "video_attached";

export interface AuditEntry {
  at: number;
  actor: string; // assistant name, "owner", or "worker"
  action: AuditAction;
  note?: string;
}

/**
 * Three approvals, kept separate on purpose:
 *  - approvals.campaign: owner accepts the brief itself (this record).
 *  - video approval: lives on the generated PlannedPost (status "awaiting_approval" -> "approved").
 *  - approvals.paidLaunch: always "disabled". Paid-ad creation is not implemented.
 */
export interface CampaignBriefRecord {
  id: string;
  schemaVersion: 1;
  status: BriefStatus;
  brief: CampaignBrief;
  warnings: string[];
  source: { assistant: string };
  createdAt: number;
  updatedAt: number;
  ownerNote?: string;
  approvals: {
    campaign: "pending" | "approved" | "changes_requested" | "rejected";
    paidLaunch: "disabled";
  };
  audit: AuditEntry[];
  video?: { provider: "heygen" | "gcs"; objectName?: string; generation?: string; providerVideoId: string; playbackUrl?: string; storagePath?: string; bytes?: number; title: string; caption: string; script: string; status: "ready"; updatedAt: number };
  postId?: string;
  payloadHash?: string;
}

export function newDraftRecord(args: {
  id: string;
  brief: CampaignBrief;
  warnings: string[];
  assistant: string;
  payloadHash: string;
  now: number;
}): CampaignBriefRecord {
  return {
    id: args.id,
    schemaVersion: 1,
    status: "draft",
    brief: args.brief,
    warnings: args.warnings,
    source: { assistant: args.assistant },
    createdAt: args.now,
    updatedAt: args.now,
    approvals: { campaign: "pending", paidLaunch: "disabled" },
    audit: [{ at: args.now, actor: args.assistant, action: "created" }],
    payloadHash: args.payloadHash,
  };
}
