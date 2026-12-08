// Campaign brief schema v1. Dependency-free so the dashboard, intake API and worker share it.
// Strict: unknown fields are rejected, so a request can never smuggle in e.g. "publish" or "launch".

export const BRIEF_SCHEMA_VERSION = 1 as const;

export const AUDIENCES = ["retail", "b2b"] as const;
export const OBJECTIVES = ["awareness", "traffic", "leads", "sales", "restocking"] as const;
export const PRODUCTS = [
  "hardwound_paper_towels",
  "individual_wrap_toilet_tissue_residential",
  "individual_wrap_toilet_tissue_commercial",
  "jumbo_toilet_tissue",
  "restaurant_napkins", // planned, not yet sold
] as const;
export const TONES = ["friendly", "professional", "urgent", "informational", "community"] as const;
export const CTA_TYPES = ["buy_online", "request_quote", "call", "restocking_conversation"] as const;
export const VENUE_TYPES = ["gym", "church", "school", "mall", "restaurant", "office", "other"] as const;

export type Audience = (typeof AUDIENCES)[number];
export type Objective = (typeof OBJECTIVES)[number];
export type Product = (typeof PRODUCTS)[number];
export type Tone = (typeof TONES)[number];
export type CtaType = (typeof CTA_TYPES)[number];
export type VenueType = (typeof VENUE_TYPES)[number];

export const PRODUCT_LABELS: Record<Product, string> = {
  hardwound_paper_towels: "Hardwound paper towels",
  individual_wrap_toilet_tissue_residential: "Individually wrapped toilet tissue (residential)",
  individual_wrap_toilet_tissue_commercial: "Individually wrapped toilet tissue (commercial)",
  jumbo_toilet_tissue: "Jumbo toilet tissue",
  restaurant_napkins: "Restaurant napkins (coming soon)",
};

export interface CampaignBrief {
  schemaVersion: typeof BRIEF_SCHEMA_VERSION;
  audience: Audience;
  objective: Objective;
  products: Product[];
  offer?: string;
  tone: Tone;
  cta: { type: CtaType; destinationUrl?: string; phone?: string };
  geo: { zip?: string; radiusMiles?: number; region?: string; venueTypes?: VenueType[] };
  campaignDate: string; // YYYY-MM-DD
  /** Informational only. Nothing in this project spends money from it. */
  budget?: { dailyUsd?: number; totalUsd?: number };
  notes?: string;
}

export type BriefValidation =
  | { ok: true; brief: CampaignBrief; warnings: string[] }
  | { ok: false; errors: string[] };

export const LIMITS = { offer: 300, notes: 1000, region: 80, url: 500, maxDailyUsd: 1000, maxTotalUsd: 50000 } as const;

const DAY_MS = 24 * 60 * 60 * 1000;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function unknownKeys(obj: Record<string, unknown>, allowed: readonly string[], path: string, errors: string[]) {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) errors.push(`${path}${k}: unknown field`);
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], path: string, errors: string[]): T | undefined {
  if (typeof v === "string" && (allowed as readonly string[]).includes(v)) return v as T;
  errors.push(`${path}: must be one of ${allowed.join(", ")}`);
  return undefined;
}

function text(v: unknown, max: number, path: string, errors: string[]): string | undefined {
  if (typeof v !== "string") { errors.push(`${path}: must be a string`); return undefined; }
  const s = v.trim();
  if (CONTROL.test(s)) { errors.push(`${path}: control characters are not allowed`); return undefined; }
  if (s.length === 0) { errors.push(`${path}: must not be empty`); return undefined; }
  if (s.length > max) { errors.push(`${path}: at most ${max} characters`); return undefined; }
  return s;
}

function httpsUrl(v: unknown, path: string, errors: string[]): string | undefined {
  const s = text(v, LIMITS.url, path, errors);
  if (!s) return undefined;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:") { errors.push(`${path}: must be an https URL`); return undefined; }
    if (u.username || u.password) { errors.push(`${path}: must not contain credentials`); return undefined; }
    return u.toString();
  } catch {
    errors.push(`${path}: not a valid URL`);
    return undefined;
  }
}

/** Accepts 10-digit US numbers or +1 / 1 prefixed; returns +1XXXXXXXXXX. */
export function normalizePhone(raw: string): string | undefined {
  const digits = raw.replace(/[\s().-]/g, "");
  const m = /^(?:\+?1)?(\d{10})$/.exec(digits);
  return m ? `+1${m[1]}` : undefined;
}

function number(v: unknown, min: number, max: number, path: string, errors: string[]): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v)) { errors.push(`${path}: must be a number`); return undefined; }
  if (v <= min && min === 0) { errors.push(`${path}: must be greater than 0`); return undefined; }
  if (v > max) { errors.push(`${path}: at most ${max}`); return undefined; }
  return Math.round(v * 100) / 100;
}

export function validateBrief(input: unknown, now: Date = new Date()): BriefValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ["brief: must be an object"] };

  unknownKeys(input, ["schemaVersion", "audience", "objective", "products", "offer", "tone", "cta", "geo", "campaignDate", "budget", "notes"], "", errors);

  if (input.schemaVersion !== BRIEF_SCHEMA_VERSION) errors.push(`schemaVersion: must be ${BRIEF_SCHEMA_VERSION}`);
  const audience = oneOf(input.audience, AUDIENCES, "audience", errors);
  const objective = oneOf(input.objective, OBJECTIVES, "objective", errors);
  const tone = oneOf(input.tone, TONES, "tone", errors);

  // products
  let products: Product[] = [];
  if (!Array.isArray(input.products) || input.products.length < 1 || input.products.length > PRODUCTS.length) {
    errors.push(`products: provide 1-${PRODUCTS.length} items`);
  } else {
    const seen = new Set<string>();
    input.products.forEach((p, i) => {
      const v = oneOf(p, PRODUCTS, `products[${i}]`, errors);
      if (v && seen.has(v)) errors.push(`products[${i}]: duplicate`);
      else if (v) { seen.add(v); products.push(v); }
    });
    if (products.includes("restaurant_napkins")) warnings.push("restaurant_napkins is planned, not yet sold: copy must say coming soon.");
  }

  const offer = input.offer === undefined ? undefined : text(input.offer, LIMITS.offer, "offer", errors);
  const notes = input.notes === undefined ? undefined : text(input.notes, LIMITS.notes, "notes", errors);

  // cta
  let cta: CampaignBrief["cta"] | undefined;
  if (!isRecord(input.cta)) {
    errors.push("cta: must be an object");
  } else {
    unknownKeys(input.cta, ["type", "destinationUrl", "phone"], "cta.", errors);
    const type = oneOf(input.cta.type, CTA_TYPES, "cta.type", errors);
    const url = input.cta.destinationUrl === undefined ? undefined : httpsUrl(input.cta.destinationUrl, "cta.destinationUrl", errors);
    let phone: string | undefined;
    if (input.cta.phone !== undefined) {
      const raw = text(input.cta.phone, 30, "cta.phone", errors);
      if (raw) {
        phone = normalizePhone(raw);
        if (!phone) errors.push("cta.phone: must be a valid US phone number");
      }
    }
    if (type === "buy_online" && !url) errors.push("cta.destinationUrl: required for buy_online");
    if (type === "call" && !phone) errors.push("cta.phone: required for call");
    if ((type === "request_quote" || type === "restocking_conversation") && !url && !phone) {
      errors.push("cta: provide destinationUrl or phone");
    }
    if (type) cta = { type, ...(url ? { destinationUrl: url } : {}), ...(phone ? { phone } : {}) };
  }

  // geo
  let geo: CampaignBrief["geo"] = {};
  if (!isRecord(input.geo)) {
    errors.push("geo: must be an object");
  } else {
    unknownKeys(input.geo, ["zip", "radiusMiles", "region", "venueTypes"], "geo.", errors);
    if (input.geo.zip !== undefined) {
      if (typeof input.geo.zip === "string" && /^\d{5}$/.test(input.geo.zip)) geo.zip = input.geo.zip;
      else errors.push("geo.zip: must be a 5-digit ZIP code");
    }
    if (input.geo.radiusMiles !== undefined) {
      const r = input.geo.radiusMiles;
      if (typeof r === "number" && Number.isInteger(r) && r >= 1 && r <= 100) geo.radiusMiles = r;
      else errors.push("geo.radiusMiles: must be an integer 1-100");
    }
    if (input.geo.region !== undefined) {
      const r = text(input.geo.region, LIMITS.region, "geo.region", errors);
      if (r) geo.region = r;
    }
    if (input.geo.venueTypes !== undefined) {
      if (!Array.isArray(input.geo.venueTypes) || input.geo.venueTypes.length > VENUE_TYPES.length) {
        errors.push("geo.venueTypes: must be an array of known venue types");
      } else {
        const v = [...new Set(input.geo.venueTypes.map((x, i) => oneOf(x, VENUE_TYPES, `geo.venueTypes[${i}]`, errors)))]
          .filter((x): x is VenueType => !!x);
        if (v.length) geo.venueTypes = v;
      }
    }
    if (audience === "retail" && !geo.zip) errors.push("geo.zip: required for retail audience");
    if (audience === "b2b" && !geo.zip && !geo.region) errors.push("geo: b2b needs geo.region or geo.zip");
  }

  // campaignDate
  let campaignDate: string | undefined;
  if (typeof input.campaignDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.campaignDate)) {
    errors.push("campaignDate: must be YYYY-MM-DD");
  } else {
    const t = Date.parse(`${input.campaignDate}T00:00:00Z`);
    if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== input.campaignDate) {
      errors.push("campaignDate: not a real date");
    } else if (t < Date.parse(now.toISOString().slice(0, 10) + "T00:00:00Z") - DAY_MS) {
      errors.push("campaignDate: must not be in the past");
    } else if (t > now.getTime() + 730 * DAY_MS) {
      errors.push("campaignDate: must be within 2 years");
    } else campaignDate = input.campaignDate;
  }

  // budget (optional, informational)
  let budget: CampaignBrief["budget"];
  if (input.budget !== undefined) {
    if (!isRecord(input.budget)) {
      errors.push("budget: must be an object");
    } else {
      unknownKeys(input.budget, ["dailyUsd", "totalUsd"], "budget.", errors);
      const b: NonNullable<CampaignBrief["budget"]> = {};
      if (input.budget.dailyUsd !== undefined) {
        const d = number(input.budget.dailyUsd, 0, LIMITS.maxDailyUsd, "budget.dailyUsd", errors);
        if (d !== undefined) b.dailyUsd = d;
      }
      if (input.budget.totalUsd !== undefined) {
        const t = number(input.budget.totalUsd, 0, LIMITS.maxTotalUsd, "budget.totalUsd", errors);
        if (t !== undefined) b.totalUsd = t;
      }
      if (b.dailyUsd === undefined && b.totalUsd === undefined) errors.push("budget: provide dailyUsd or totalUsd");
      else budget = b;
    }
  }

  if (errors.length || !audience || !objective || !tone || !cta || !campaignDate) {
    return { ok: false, errors: errors.length ? errors : ["brief: invalid"] };
  }

  const brief: CampaignBrief = {
    schemaVersion: BRIEF_SCHEMA_VERSION,
    audience, objective, products, tone, cta, geo, campaignDate,
    ...(offer ? { offer } : {}),
    ...(budget ? { budget } : {}),
    ...(notes ? { notes } : {}),
  };
  return { ok: true, brief, warnings };
}
