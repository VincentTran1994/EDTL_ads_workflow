import type { LogRecord, PlannedPost, Settings } from "../src/lib/types.ts";
import { DEFAULT_SETTINGS } from "../src/lib/types.ts";
import type { CampaignBriefRecord } from "../src/lib/campaign.ts";

// Storage interface. The Firestore implementation is in firestore-store.ts;
// the in-memory one is used for local runs and tests.
export interface Store {
  getSettings(): Promise<Settings>;
  addLog(log: LogRecord): Promise<void>;
  listLogs(): Promise<LogRecord[]>;
  deleteLogs(ids: string[]): Promise<void>;
  listDuePosts(): Promise<PlannedPost[]>;
  updatePost(post: PlannedPost): Promise<void>;
  createPost(post: PlannedPost): Promise<void>;
  getBrief(id: string): Promise<CampaignBriefRecord | null>;
  /** Owner-accepted briefs that have not produced a post yet. */
  listAcceptedBriefsWithoutPost(): Promise<CampaignBriefRecord[]>;
  markBriefConverted(briefId: string, postId: string, now: number): Promise<void>;
}

export class MemoryStore implements Store {
  settings: Settings = { ...DEFAULT_SETTINGS };
  logs: LogRecord[] = [];
  posts: PlannedPost[] = [];
  briefs: CampaignBriefRecord[] = [];

  async getSettings() { return this.settings; }
  async addLog(log: LogRecord) { this.logs.push(log); }
  async listLogs() { return [...this.logs]; }
  async deleteLogs(ids: string[]) {
    const drop = new Set(ids);
    this.logs = this.logs.filter((l) => !drop.has(l.id));
  }
  async listDuePosts() { return this.posts.filter((p) => p.status === "planned"); }
  async updatePost(post: PlannedPost) {
    this.posts = this.posts.map((p) => (p.id === post.id ? post : p));
  }
  async createPost(post: PlannedPost) { this.posts.push(post); }
  async getBrief(id: string) { return this.briefs.find((b) => b.id === id) ?? null; }
  async listAcceptedBriefsWithoutPost() {
    return this.briefs.filter((b) => b.status === "accepted" && !b.postId);
  }
  async markBriefConverted(briefId: string, postId: string, now: number) {
    const b = this.briefs.find((x) => x.id === briefId);
    if (!b) return;
    b.postId = postId;
    b.updatedAt = now;
    b.audit.push({ at: now, actor: "worker", action: "converted_to_post", note: postId });
  }
}
