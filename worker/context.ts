import { readFileSync } from "node:fs";

export interface ApprovedContext {
  approved: boolean;
  approvedBy: string | null;
  approvedAt: string | null;
  brand: string;
  website: string;
  facts: string[];
  forbiddenClaims: string[];
}

/** Returns null if the file is missing or malformed. Callers must also check .approved. */
export function parseApprovedContext(raw: string): ApprovedContext | null {
  try {
    const j = JSON.parse(raw) as Partial<ApprovedContext>;
    if (typeof j.approved !== "boolean" || typeof j.brand !== "string" || typeof j.website !== "string") return null;
    if (!Array.isArray(j.facts) || !j.facts.every((f) => typeof f === "string")) return null;
    if (!Array.isArray(j.forbiddenClaims) || !j.forbiddenClaims.every((f) => typeof f === "string")) return null;
    return {
      approved: j.approved,
      approvedBy: j.approvedBy ?? null,
      approvedAt: j.approvedAt ?? null,
      brand: j.brand,
      website: j.website,
      facts: j.facts,
      forbiddenClaims: j.forbiddenClaims,
    };
  } catch {
    return null;
  }
}

export function loadApprovedContext(path = new URL("../content/approved-context.json", import.meta.url)): ApprovedContext | null {
  try {
    return parseApprovedContext(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/** A brief may only drive generation when the owner-approved context is present and approved with facts. */
export function usableContext(ctx: ApprovedContext | null): ApprovedContext | null {
  return ctx && ctx.approved && ctx.facts.length > 0 ? ctx : null;
}
