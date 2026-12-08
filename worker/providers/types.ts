import type { Platform, PlannedPost } from "../../src/lib/types.ts";
import type { GenerationContext } from "./prompt.ts";

export interface ScriptResult { script: string; caption: string }

export interface ScriptProvider {
  /** gen is present when the post comes from an accepted campaign brief. */
  generate(post: PlannedPost, gen?: GenerationContext): Promise<ScriptResult>;
}
export interface VideoProvider {
  /** Returns a URL to the finished video. */
  render(post: PlannedPost, script: string): Promise<string>;
}
export interface PosterProvider {
  /** Returns the platform's post id/URL. Not used by the intake or brief flow. */
  publish(platform: Platform, post: PlannedPost): Promise<string>;
}

export interface Providers {
  scripts: ScriptProvider;
  video: VideoProvider;
  poster: PosterProvider;
}
