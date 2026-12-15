import { createHash, timingSafeEqual } from "node:crypto";
import { AUDIENCES, OBJECTIVES, PRODUCTS, CTA_TYPES, VENUE_TYPES } from "../../src/lib/brief.ts";

const toolName = "readCampaignSummary";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const briefStatuses = new Set(["draft", "accepted", "changes_requested", "rejected"]);
const campaignApprovals = new Set(["pending", "approved", "changes_requested", "rejected"]);
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const enumValue = (value: unknown, allowed: Set<string>) =>
  typeof value === "string" && allowed.has(value) ? value : null;
const timestamp = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15
    ? new Date(value).toISOString() : null;

const enumList = (value: unknown, allowed: readonly string[]) =>
  Array.isArray(value) ? [...new Set(value.filter((item): item is string =>
    typeof item === "string" && allowed.includes(item)))].slice(0, 12) : [];
function briefTargeting(value: unknown) {
  const brief = object(value);
  if (!brief) return null;
  const geo = object(brief.geo);
  const region = geo?.region;
  const zip = geo?.zip;
  const radius = geo?.radiusMiles;
  const campaignDate = brief.campaignDate;
  return {
    audience: enumValue(brief.audience, new Set(AUDIENCES)),
    objective: enumValue(brief.objective, new Set(OBJECTIVES)),
    products: enumList(brief.products, PRODUCTS),
    callToAction: enumValue(object(brief.cta)?.type, new Set(CTA_TYPES)),
    campaignDate: typeof campaignDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(campaignDate) ? campaignDate : null,
    plannedGeography: {
      region: typeof region === "string" && region.length <= 80 ? region : null,
      zip: typeof zip === "string" && /^\d{5}$/.test(zip) ? zip : null,
      radiusMiles: typeof radius === "number" && Number.isFinite(radius) && radius > 0 && radius <= 100 ? radius : null,
      venueTypes: enumList(geo?.venueTypes, VENUE_TYPES),
    },
  };
}

export interface CampaignReader {
  getFacebookActivity?(): Promise<Record<string, unknown>[]>;
  countDrafts(): Promise<number>;
  getStatus(campaignId: string): Promise<Record<string, unknown> | null>;
}

export async function handleCampaignRead(
  method: string,
  credential: string | undefined,
  raw: string,
  expectedHash: string,
  reader: CampaignReader,
): Promise<{ status: number; body: unknown }> {
  // The existing single digest remains valid. One additional digest supports a
  // separate cloud reader without copying or revoking the original reader.
  if (!/^[a-f0-9]{64}(?:,[a-f0-9]{64})?$/.test(expectedHash)) {
    return { status: 503, body: { error: "Read connection not configured" } };
  }
  if (!credential || !/^[A-Za-z0-9_-]{43,128}$/.test(credential)) {
    return { status: 401, body: { error: "Unauthorized" } };
  }
  const actual = createHash("sha256").update(credential).digest();
  const matches = expectedHash.split(",").map((hash) => timingSafeEqual(actual, Buffer.from(hash, "hex")));
  if (!matches.includes(true)) return { status: 401, body: { error: "Unauthorized" } };
  if (method !== "POST") return { status: 405, body: { error: "Use POST" } };
  if (Buffer.byteLength(raw, "utf8") > 4096) return { status: 413, body: { error: "Request too large" } };

  let request: Record<string, unknown> | null;
  try { request = object(JSON.parse(raw)); } catch { return { status: 400, body: { error: "Invalid JSON" } }; }
  const rawId = request?.id;
  const id = typeof rawId === "string" || typeof rawId === "number" ? rawId : null;
  const rpc = (key: "result" | "error", value: unknown) => ({ status: 200, body: { jsonrpc: "2.0", id, [key]: value } });
  const ok = (value: unknown) => rpc("result", value);
  const error = (code: number, message: string) => rpc("error", { code, message });
  if (!request || request.jsonrpc !== "2.0" || typeof request.method !== "string") return error(-32600, "Invalid request");
  if (rawId === undefined && request.method === "notifications/initialized") return { status: 202, body: null };
  if (id === null) return error(-32600, "A request ID is required");

  if (request.method === "initialize") return ok({
    protocolVersion: "2025-03-26",
    capabilities: { tools: {} },
    serverInfo: { name: "edtl-campaign-read", version: "0.1.0" },
  });
  if (request.method === "ping") return ok({});
  if (request.method === "tools/list") return ok({ tools: [{
    name: toolName,
    description: "Count EDTL drafts in Firestore and, if given a campaign ID, return review status and planned campaign targeting. Planned targeting is not delivered ad reach. Does not return marketing copy, customer data, or media URLs.",
    annotations: { readOnlyHint: true, destructiveHint: false },
    inputSchema: { type: "object", additionalProperties: false, properties: {
      campaignId: { type: "string", description: "Optional existing campaign UUID", pattern: uuid.source },
    } },
  }, ...(reader.getFacebookActivity ? [{
    name: "readFacebookActivity",
    description: "Read up to 30 recent organic Sevenfold Facebook handoffs and confirmed publication status. Engagement counts are observed reactions and comments, not ad reach. No media, contacts or write access.",
    annotations: { readOnlyHint: true, destructiveHint: false },
    inputSchema: { type: "object", additionalProperties: false },
  }] : [])] });
  if (request.method !== "tools/call") return error(-32601, "Method not found");
  const params = object(request.params);
  if (params?.name === "readFacebookActivity" && reader.getFacebookActivity) {
    const args = params.arguments === undefined ? {} : object(params.arguments);
    if (!args || Object.keys(args).length) return error(-32602, "No arguments are accepted");
    try {
      const rows = await reader.getFacebookActivity();
      const data = rows.slice(0, 30).map(row => ({
        kind: enumValue(row.kind, new Set(["photo", "reel"])),
        sourceId: typeof row.sourceId === "string" && /^[a-zA-Z0-9_-]{1,90}$/.test(row.sourceId) ? row.sourceId : null,
        status: enumValue(row.status, new Set(["pending_review", "published", "needs_attention"])),
        lastVerifiedAt: timestamp(row.lastVerifiedAt),
        syncUnconfirmed: row.syncUnconfirmed === true,
        reactions: typeof row.reactions === "number" && Number.isSafeInteger(row.reactions) && row.reactions >= 0 ? row.reactions : null,
        reactionsVerifiedAt: timestamp(row.reactionsVerifiedAt),
        comments: typeof row.comments === "number" && Number.isSafeInteger(row.comments) && row.comments >= 0 ? row.comments : null,
        commentsVerifiedAt: timestamp(row.commentsVerifiedAt),
      }));
      return ok({ content: [{ type: "text", text: JSON.stringify({ activity: data }) }], isError: false });
    } catch { return ok({ content: [{ type: "text", text: "Could not read Facebook activity." }], isError: true }); }
  }
  if (!params || params.name !== toolName) return error(-32602, "Unknown tool");
  const args = params.arguments === undefined ? {} : object(params.arguments);
  if (!args || Object.keys(args).some((k) => k !== "campaignId")) return error(-32602, "Invalid arguments");
  const campaignId = args.campaignId;
  if (campaignId !== undefined && (typeof campaignId !== "string" || !uuid.test(campaignId))) {
    return error(-32602, "campaignId must be a lowercase UUID");
  }

  try {
    const [draftCount, record] = await Promise.all([
      reader.countDrafts(),
      typeof campaignId === "string" ? reader.getStatus(campaignId) : Promise.resolve(null),
    ]);
    if (!Number.isSafeInteger(draftCount) || draftCount < 0) throw new Error("Invalid count");
    const data = {
      draftCount,
      ...(typeof campaignId === "string" ? {
        campaign: record ? {
          id: campaignId,
          status: enumValue(record.status, briefStatuses),
          campaignApproval: enumValue(object(record.approvals)?.campaign, campaignApprovals),
          updatedAt: timestamp(record.updatedAt),
          targeting: briefTargeting(record.brief),
        } : null,
      } : {}),
    };
    return ok({ content: [{ type: "text", text: JSON.stringify(data) }], isError: false });
  } catch {
    return ok({ content: [{ type: "text", text: "Could not read campaign data." }], isError: true });
  }
}
