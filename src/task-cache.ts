// Mehmet Mert Seyhan, 2300007247
import type { tasks } from "./schema.ts";

type Task = typeof tasks.$inferSelect;
type CacheEntry = { task: Task; expiresAt: number; instance: string };
export const TASK_CACHE_TTL_MS = 60_000;

/** One cache instance per app. SQLite remains the source of truth. */
export class TaskCache {
  private enabled = true;
  private instance = crypto.randomUUID();

  constructor(
    private kv: Deno.Kv,
    private databaseKey: string,
    private now: () => number = Date.now,
  ) {}

  private key(userId: number, id: number): Deno.KvKey {
    return ["task", this.databaseKey, userId, id];
  }

  private revisionKey(userId: number, id: number): Deno.KvKey {
    return ["task-revision", this.databaseKey, userId, id];
  }

  async get(
    userId: number,
    id: number,
    load: () => Promise<Task | undefined>,
  ): Promise<Task | undefined> {
    if (!this.enabled) return await load();
    const key = this.key(userId, id);
    let entries;
    try {
      entries = await this.kv.getMany<[CacheEntry, string]>([
        key,
        this.revisionKey(userId, id),
      ]);
    } catch {
      this.enabled = false;
      return await load();
    }
    const [hit, revision] = entries;
    if (
      hit.value?.instance === this.instance && hit.value.expiresAt > this.now() &&
      hit.value.task.userId === userId && hit.value.task.id === id &&
      hit.value.task.deletedAt === null
    ) {
      return hit.value.task;
    }
    const task = await load();
    if (task && task.userId === userId && task.id === id && task.deletedAt === null) {
      try {
        // Invalidation changes this revision, preventing a slow old read from refilling the cache.
        await this.kv.atomic().check(revision).set(
          key,
          {
            task,
            expiresAt: this.now() + TASK_CACHE_TTL_MS,
            instance: this.instance,
          } satisfies CacheEntry,
          { expireIn: TASK_CACHE_TTL_MS },
        ).commit();
      } catch {
        this.enabled = false;
      }
    }
    return task;
  }

  async invalidate(userId: number, id: number) {
    if (!this.enabled) return;
    try {
      await this.kv.atomic()
        .set(this.revisionKey(userId, id), crypto.randomUUID())
        .delete(this.key(userId, id)).commit();
    } catch {
      // Never serve possibly stale entries after a cache failure. Restart creates a fresh instance.
      this.enabled = false;
    }
  }
}
