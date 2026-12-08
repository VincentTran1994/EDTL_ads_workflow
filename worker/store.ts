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

export class MemoryStore implements Store {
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
  async updatePost(post: PlannedPost) {
    this.posts = this.posts.map((p) => (p.id === post.id ? post : p));
  }
}
