import type { LogRecord, PlannedPost, Settings } from "../src/lib/types.ts";
import { DEFAULT_SETTINGS } from "../src/lib/types.ts";

// Storage interface. A Firestore implementation (firebase-admin) is added later;
// the in-memory one is used for local runs and tests.
export interface Store {
  getSettings(): Promise<Settings>;
  addLog(log: LogRecord): Promise<void>;
  listLogs(): Promise<LogRecord[]>;
  deleteLogs(ids: string[]): Promise<void>;
  listDuePosts(): Promise<PlannedPost[]>;
  updatePost(post: PlannedPost): Promise<void>;
}

export interface VideoStore extends Store {
  listVideoPosts(): Promise<PlannedPost[]>;
  transition(post: PlannedPost, changes: Partial<PlannedPost>, publishDay?: string): Promise<boolean>;
}

export class MemoryStore implements VideoStore {
  private publishDays = new Set<string>();
  settings: Settings = { ...DEFAULT_SETTINGS };
  logs: LogRecord[] = [];
  posts: PlannedPost[] = [];

  async getSettings() { return this.settings; }
  async addLog(log: LogRecord) { this.logs.push(log); }
  async listLogs() { return [...this.logs]; }
  async deleteLogs(ids: string[]) {
    const drop = new Set(ids);
    this.logs = this.logs.filter((l) => !drop.has(l.id));
  }
  async listDuePosts() { return this.posts.filter((p) => p.status === "planned"); }
  async listVideoPosts() { return this.posts.filter((post) => post.generateVideo); }
  async transition(post: PlannedPost, changes: Partial<PlannedPost>, publishDay?: string) {
    const current = this.posts.find(({ id }) => id === post.id);
    if (!current?.generateVideo || current.status !== post.status ||
        current.heygenVideoId !== post.heygenVideoId || current.publishAt !== post.publishAt ||
        (publishDay && this.publishDays.has(publishDay))) return false;
    const startingExternalWork = changes.status === "publishing" ||
      (post.status === "planned" && changes.status === "rendering");
    if (startingExternalWork && (this.settings.dryRun || this.settings.killSwitch)) return false;
    if (publishDay) this.publishDays.add(publishDay);
    await this.updatePost({ ...current, ...changes });
    return true;
  }
  async updatePost(post: PlannedPost) {
    this.posts = this.posts.map((p) => (p.id === post.id ? post : p));
  }
}
