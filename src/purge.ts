// Mehmet Mert Seyhan, 2300007247
import { and, eq, lt } from "drizzle-orm";
import type { AttachmentStore } from "./attachments.ts";
import type { Db } from "./db.ts";
import type { LogWriter } from "./logging.ts";
import { tasks } from "./schema.ts";
import type { TaskSocketHub } from "./websocket.ts";
import type { TaskCache } from "./task-cache.ts";

type PurgeOptions = {
  now?: number;
  attachments?: AttachmentStore;
  sockets?: TaskSocketHub;
  writeLog?: LogWriter;
  cache?: TaskCache;
};

/** Permanently remove tasks completed strictly more than `days` days ago. */
export async function purgeOldDone(
  database: Db,
  days: number,
  options: PurgeOptions = {},
): Promise<number> {
  const now = options.now ?? Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(days) || days <= 0 || !Number.isSafeInteger(days * 86400)) {
    throw new RangeError("Purge days must be a positive safe integer.");
  }
  if (!Number.isSafeInteger(now) || now < 0) {
    throw new RangeError("Purge time must be Unix seconds.");
  }
  const removed = await database.db.delete(tasks).where(and(
    eq(tasks.status, "done"),
    lt(tasks.completedAt, now - days * 86400),
  )).returning();

  // These side effects run only after the database deletion succeeds.
  for (const task of removed) {
    await options.cache?.invalidate(task.userId, task.id);
    if (task.attachment && options.attachments) {
      try {
        await options.attachments.remove(task.attachment);
      } catch {
        options.writeLog?.(
          JSON.stringify({ job: "purge", error: "attachment_cleanup_failed" }),
        );
      }
    }
    options.sockets?.publish(task.userId, "deleted", { ...task, deletedAt: now });
  }
  return removed.length;
}

export async function runPurgeJob(database: Db, days = 30, options: PurgeOptions = {}) {
  const write = options.writeLog ?? console.log;
  try {
    const removed = await purgeOldDone(database, days, { ...options, writeLog: write });
    write(JSON.stringify({ job: "purge", removed }));
    return removed;
  } catch {
    write(JSON.stringify({ job: "purge", error: "purge_failed" }));
    throw new Error("Purge job failed");
  }
}
