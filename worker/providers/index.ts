import type { PlannedPost } from "../../src/lib/types.ts";
import { buildPrompt, type GenerationContext } from "./prompt.ts";
import type { Providers, ScriptProvider } from "./types.ts";

// Mock providers: used in dry-run and tests. Nothing external is called, nothing is spent.
export const mockProviders: Providers = {
  scripts: {
    async generate(post, gen) {
      const tail = gen ? ` (brief: ${gen.brief.audience}/${gen.brief.objective})` : "";
      return { script: `[mock] Script for "${post.theme}"${tail}`, caption: `[mock] ${post.hook}` };
    },
  },
  video: {
    async render(post) {
      return `mock://video/${post.id}.mp4`;
    },
  },
  poster: {
    async publish(platform, post) {
      return `mock://${platform}/${post.id}`;
    },
  },
};

// Real script generation through the Gemini REST API (needs GEMINI_API_KEY).
export function createGeminiScripts(apiKey: string, model = process.env.GEMINI_MODEL ?? "gemini-2.5-flash"): ScriptProvider {
  return {
    async generate(post: PlannedPost, gen?: GenerationContext) {
      const prompt = gen
        ? buildPrompt(gen)
        : `Write a 20-second video ad script and a one-line social caption for edtlenterprise.com.\n` +
          `Theme: ${post.theme}\nHook: ${post.hook}\nReply as JSON: {"script": "...", "caption": "..."}. No markdown.`;
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json" },
          }),
        },
      );
      if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      const text = body.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) throw new Error("Gemini returned no text");
      const parsed = JSON.parse(text) as { script?: string; caption?: string };
      if (!parsed.script || !parsed.caption) throw new Error("Gemini JSON missing script/caption");
      return { script: parsed.script, caption: parsed.caption };
    },
  };
}

// HeyGen is not implemented yet. Live runs fail this step visibly instead of faking a video.
export const unavailableVideo: Providers["video"] = {
  async render() {
    throw new Error("HeyGen video provider is not configured");
  },
};
