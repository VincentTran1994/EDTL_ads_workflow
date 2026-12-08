import { test } from "node:test";
import assert from "node:assert/strict";
import { validateBrief, normalizePhone } from "./brief.ts";

const NOW = new Date("2026-12-08T14:00:00Z");

const retail = () => ({
  schemaVersion: 1,
  audience: "retail",
  objective: "sales",
  products: ["hardwound_paper_towels", "jumbo_toilet_tissue"],
  offer: "Free local delivery on first order",
  tone: "friendly",
  cta: { type: "buy_online", destinationUrl: "https://edtlenterprise.com/shop" },
  geo: { zip: "30548", radiusMiles: 25 },
  campaignDate: "2026-12-20",
});

const b2b = () => ({
  schemaVersion: 1,
  audience: "b2b",
  objective: "restocking",
  products: ["individual_wrap_toilet_tissue_commercial"],
  tone: "professional",
  cta: { type: "call", phone: "(678) 555-0142" },
  geo: { region: "Atlanta metro", venueTypes: ["gym", "church", "school", "mall"] },
  campaignDate: "2026-12-15",
  budget: { dailyUsd: 20, totalUsd: 400 },
});

const errorsFor = (input: unknown) => {
  const r = validateBrief(input, NOW);
  assert.equal(r.ok, false);
  return r.ok ? [] : r.errors;
};

test("valid retail and b2b briefs pass", () => {
  assert.equal(validateBrief(retail(), NOW).ok, true);
  const r = validateBrief(b2b(), NOW);
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.brief.cta.phone, "+16785550142");
});

test("unknown fields are rejected at every level", () => {
  assert.ok(errorsFor({ ...retail(), launchAds: true }).some((e) => e.includes("launchAds")));
  assert.ok(errorsFor({ ...retail(), cta: { type: "buy_online", destinationUrl: "https://a.com", publish: true } }).some((e) => e.includes("publish")));
  assert.ok(errorsFor({ ...retail(), budget: { dailyUsd: 5, autoSpend: true } }).some((e) => e.includes("autoSpend")));
});

test("schema version must match", () => {
  assert.ok(errorsFor({ ...retail(), schemaVersion: 2 }).some((e) => e.startsWith("schemaVersion")));
});

test("retail needs a ZIP, b2b needs a region or ZIP", () => {
  assert.ok(errorsFor({ ...retail(), geo: {} }).some((e) => e.includes("geo.zip")));
  assert.ok(errorsFor({ ...b2b(), geo: {} }).some((e) => e.startsWith("geo")));
});

test("CTA requires the matching destination", () => {
  assert.ok(errorsFor({ ...retail(), cta: { type: "buy_online" } }).some((e) => e.includes("destinationUrl")));
  assert.ok(errorsFor({ ...b2b(), cta: { type: "call" } }).some((e) => e.includes("cta.phone")));
  assert.ok(errorsFor({ ...b2b(), cta: { type: "request_quote" } }).some((e) => e.startsWith("cta")));
});

test("only https URLs without credentials are accepted", () => {
  assert.ok(errorsFor({ ...retail(), cta: { type: "buy_online", destinationUrl: "http://edtlenterprise.com" } }).some((e) => e.includes("https")));
  assert.ok(errorsFor({ ...retail(), cta: { type: "buy_online", destinationUrl: "https://user:pw@edtlenterprise.com" } }).some((e) => e.includes("credentials")));
  assert.ok(errorsFor({ ...retail(), cta: { type: "buy_online", destinationUrl: "javascript:alert(1)" } }).length > 0);
});

test("phone numbers are normalized or rejected", () => {
  assert.equal(normalizePhone("1-678-555-0142"), "+16785550142");
  assert.equal(normalizePhone("12345"), undefined);
  assert.ok(errorsFor({ ...b2b(), cta: { type: "call", phone: "12345" } }).some((e) => e.includes("phone")));
});

test("products must be known, unique and non-empty", () => {
  assert.ok(errorsFor({ ...retail(), products: [] }).some((e) => e.startsWith("products")));
  assert.ok(errorsFor({ ...retail(), products: ["gold_bars"] }).some((e) => e.includes("products[0]")));
  assert.ok(errorsFor({ ...retail(), products: ["jumbo_toilet_tissue", "jumbo_toilet_tissue"] }).some((e) => e.includes("duplicate")));
});

test("restaurant napkins are accepted with a coming-soon warning", () => {
  const r = validateBrief({ ...retail(), products: ["restaurant_napkins"] }, NOW);
  assert.equal(r.ok, true);
  if (r.ok) assert.ok(r.warnings[0].includes("coming soon"));
});

test("campaign date must be a real, non-past date within 2 years", () => {
  assert.ok(errorsFor({ ...retail(), campaignDate: "2026-02-30" }).some((e) => e.includes("real date")));
  assert.ok(errorsFor({ ...retail(), campaignDate: "2026-12-01" }).some((e) => e.includes("past")));
  assert.ok(errorsFor({ ...retail(), campaignDate: "2030-01-01" }).some((e) => e.includes("2 years")));
  assert.ok(errorsFor({ ...retail(), campaignDate: "12/20/2026" }).some((e) => e.includes("YYYY-MM-DD")));
  assert.equal(validateBrief({ ...retail(), campaignDate: "2026-12-07" }, NOW).ok, true); // one day grace
});

test("budget is optional but bounded", () => {
  assert.ok(errorsFor({ ...retail(), budget: {} }).some((e) => e.startsWith("budget")));
  assert.ok(errorsFor({ ...retail(), budget: { dailyUsd: -5 } }).length > 0);
  assert.ok(errorsFor({ ...retail(), budget: { dailyUsd: 999999 } }).some((e) => e.includes("at most")));
  assert.ok(errorsFor({ ...retail(), budget: { dailyUsd: "20" } }).some((e) => e.includes("number")));
});

test("string limits and control characters", () => {
  assert.ok(errorsFor({ ...retail(), offer: "x".repeat(301) }).some((e) => e.includes("at most 300")));
  assert.ok(errorsFor({ ...retail(), notes: "a\u0000b" }).some((e) => e.includes("control")));
  assert.ok(errorsFor({ ...retail(), offer: 5 }).some((e) => e.includes("string")));
});

test("non-objects are rejected", () => {
  assert.equal(validateBrief(null, NOW).ok, false);
  assert.equal(validateBrief([], NOW).ok, false);
  assert.equal(validateBrief("brief", NOW).ok, false);
});
