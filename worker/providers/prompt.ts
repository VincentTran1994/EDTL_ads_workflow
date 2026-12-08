import { PRODUCT_LABELS } from "../../src/lib/brief.ts";
import type { CampaignBrief } from "../../src/lib/brief.ts";
import type { ApprovedContext } from "../context.ts";

export interface GenerationContext {
  brief: CampaignBrief;
  context: ApprovedContext;
}

/** Pure prompt builder: the brief and approved website context are the only inputs to generation. */
export function buildPrompt({ brief, context }: GenerationContext): string {
  const where = [
    brief.geo.zip ? `near ZIP ${brief.geo.zip}${brief.geo.radiusMiles ? ` (${brief.geo.radiusMiles} mi)` : ""}` : "",
    brief.geo.region ?? "",
    brief.geo.venueTypes?.length ? `venue types: ${brief.geo.venueTypes.join(", ")}` : "",
  ].filter(Boolean).join("; ");
  const cta = [brief.cta.type.replace(/_/g, " "), brief.cta.destinationUrl, brief.cta.phone].filter(Boolean).join(" | ");

  return [
    `Write a 20-second video ad script and a one-line social caption for ${context.brand} (${context.website}).`,
    `Audience: ${brief.audience === "b2b" ? "businesses (B2B)" : "local retail customers"}. Objective: ${brief.objective}.`,
    `Products: ${brief.products.map((p) => PRODUCT_LABELS[p]).join(", ")}.`,
    brief.offer ? `Offer: ${brief.offer}` : "",
    `Tone: ${brief.tone}. Location: ${where}. Call to action: ${cta}.`,
    brief.notes ? `Owner notes: ${brief.notes}` : "",
    `Approved facts (the ONLY factual claims you may make):\n${context.facts.map((f) => `- ${f}`).join("\n")}`,
    `Rules:\n${context.forbiddenClaims.map((f) => `- ${f}`).join("\n")}`,
    `Reply as JSON: {"script": "...", "caption": "..."}. No markdown.`,
  ].filter(Boolean).join("\n");
}
