// Mehmet Mert Seyhan, 2300007247
import { and, count, eq, isNull } from "drizzle-orm";
import type { Db } from "./db.ts";
import { tasks } from "./schema.ts";

export type TaskSummary = Record<"todo" | "in-progress" | "done", number>;

export function emptyTaskSummary(): TaskSummary {
  return { todo: 0, "in-progress": 0, done: 0 };
}

/** Count only the caller's active tasks, using one grouped query. */
export async function getTaskSummary({ db }: Db, userId: number): Promise<TaskSummary> {
  const rows = await db.select({ status: tasks.status, total: count() })
    .from(tasks)
    .where(and(eq(tasks.userId, userId), isNull(tasks.deletedAt)))
    .groupBy(tasks.status);

  const summary = emptyTaskSummary();
  for (const row of rows) summary[row.status] = row.total;
  return summary;
}
