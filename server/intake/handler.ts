import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { newDraftRecord } from "../../src/lib/campaign.ts";
import { validateBrief } from "../../src/lib/brief.ts";
import type { IntakeStore } from "./store.ts";

export const INTAKE_PATH = "/v1/campaign-briefs";
export const MAX_BODY_BYTES = 16 * 1024;
export const MAX_REQUEST_AGE_MS = 15 * 60 * 1000;
export const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MAX_PER_HOUR = 20;

export interface IntakeRequest {
  method: string;
  path: string;
  headers: Record<string, string | undefined>; // lower-case keys
  body: string;
}
export interface IntakeResponse {
  status: number;
  body: unknown;
}
export interface IntakeDeps {
  store: IntakeStore;
  /** assistant name -> sha256 hex of its token. Plain tokens are never stored. */
  tokens: Record<string, string>;
  /** Internal MCP preview only; never set for the public REST route. */
  trustedAssistant?: string | null;
  now?: () => number;
  newId?: () => string;
}

export function sha256Hex(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

const err = (status: number, code: string, message: string, details?: unknown): IntakeResponse => ({
  status,
  body: { error: { code, message, ...(details ? { details } : {}) } },
});

/** Returns the assistant name for a valid bearer token, comparing against every entry in constant time. */
export function authenticate(header: string | undefined, tokens: Record<string, string>): string | null {
  const m = /^Bearer\s+(\S{16,512})$/i.exec(header ?? "");
  if (!m) return null;
  const given = Buffer.from(sha256Hex(m[1]), "hex");
  let match: string | null = null;
  for (const [assistant, hash] of Object.entries(tokens)) {
    const want = Buffer.from(hash, "hex");
    if (want.length === given.length && timingSafeEqual(want, given)) match = assistant;
  }
  return match;
}

export async function handleIntake(req: IntakeRequest, deps: IntakeDeps): Promise<IntakeResponse> {
  const now = (deps.now ?? Date.now)();

  if (req.path !== INTAKE_PATH) return err(404, "not_found", "Unknown path");
  if (req.method !== "POST") return err(405, "method_not_allowed", "Use POST");
  if (Object.keys(deps.tokens).length === 0) return err(503, "intake_not_configured", "No intake tokens configured");

  // Authenticate before reading or parsing anything else.
  // Cloud Functions can intercept Authorization: Bearer as Google IAM credentials.
  // Custom GPT Actions use a dedicated header; retain Bearer for standalone clients.
  const actionToken = req.headers["x-edtl-intake-token"];
  const assistant = deps.trustedAssistant ?? authenticate(actionToken ? `Bearer ${actionToken}` : req.headers["authorization"], deps.tokens);
  if (!assistant) return err(401, "unauthorized", "Missing or invalid bearer token");

  if (!(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
    return err(415, "unsupported_media_type", "Content-Type must be application/json");
  }
  if (Buffer.byteLength(req.body, "utf8") > MAX_BODY_BYTES) {
    return err(413, "payload_too_large", `Body must be at most ${MAX_BODY_BYTES} bytes`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(req.body);
  } catch {
    return err(400, "invalid_json", "Body is not valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return err(400, "invalid_request", "Body must be a JSON object");
  }

  const env = parsed as Record<string, unknown>;
  const extra = Object.keys(env).filter((k) => !["idempotencyKey", "requestedAt", "brief"].includes(k));
  if (extra.length) return err(400, "invalid_request", "Unknown top-level fields", extra);

  const key = env.idempotencyKey;
  if (typeof key !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(key)) {
    return err(400, "invalid_idempotency_key", "idempotencyKey must be 16-64 characters of A-Z a-z 0-9 _ -");
  }

  // Optional freshness check. Assistants without a reliable clock may omit requestedAt;
  // replay protection still comes from idempotencyKey + payload hash.
  if (env.requestedAt !== undefined) {
    const t = typeof env.requestedAt === "string" ? Date.parse(env.requestedAt) : NaN;
    if (Number.isNaN(t)) return err(400, "invalid_request", "requestedAt must be an ISO-8601 timestamp");
    if (Math.abs(now - t) > MAX_REQUEST_AGE_MS) return err(400, "stale_request", "requestedAt is outside the allowed 15 minute window");
  }

  const v = validateBrief(env.brief, new Date(now));
  if (!v.ok) return err(422, "invalid_brief", "Brief failed validation", v.errors);

  const payloadHash = sha256Hex(canonicalJson(v.brief));
  const keyHash = sha256Hex(`${assistant}:${key}`);
  const record = newDraftRecord({
    id: (deps.newId ?? randomUUID)(),
    brief: v.brief,
    warnings: v.warnings,
    assistant,
    payloadHash,
    now,
  });

  const hour = new Date(now).toISOString().slice(0, 13).replace(/\D/g, "");
  const res = await deps.store.create(record, keyHash, payloadHash, {
    duplicateSinceMs: now - DUPLICATE_WINDOW_MS,
    hourBucket: hour,
    maxPerHour: MAX_PER_HOUR,
  });

  switch (res.outcome) {
    case "created":
      return { status: 201, body: summary(res.record, false) };
    case "replayed":
      return { status: 200, body: summary(res.record, true) };
    case "duplicate":
      return err(409, "duplicate_brief", "An identical brief was already submitted in the last 24 hours", { id: res.record.id });
    case "conflict":
      return err(409, "idempotency_key_reuse", "This idempotencyKey was already used with a different brief", { id: res.existingId });
    case "rate_limited":
      return err(429, "rate_limited", `At most ${MAX_PER_HOUR} briefs per hour per assistant`);
  }
}

function summary(r: { id: string; status: string; warnings: string[] }, replayed: boolean) {
  return {
    id: r.id,
    status: r.status, // always "draft" on creation: owner must accept it in the dashboard
    replayed,
    warnings: r.warnings,
    message: "Draft saved. Nothing is published or spent; the owner reviews it in the dashboard.",
  };
}
