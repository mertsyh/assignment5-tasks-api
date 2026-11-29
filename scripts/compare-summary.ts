// Mehmet Mert Seyhan, 2300007247
import { assertEquals } from "@std/assert";
import { and, count, eq, isNull } from "drizzle-orm";
import type { Logger } from "drizzle-orm/logger";
import { createDb, type Db, migrate } from "../src/db.ts";
import { tasks, users } from "../src/schema.ts";
import { emptyTaskSummary, getTaskSummary, type TaskSummary } from "../src/summary.ts";

export class QueryRecorder implements Logger {
  entries: { query: string; params: unknown[] }[] = [];

  logQuery(query: string, params: unknown[]): void {
    this.entries.push({ query, params: [...params] });
  }

  clear(): void {
    this.entries.length = 0;
  }
}

/** The handout's per-status example: one list plus one COUNT per present status. */
export async function summaryByStatusQueries(
  { db }: Db,
  userId: number,
): Promise<TaskSummary> {
  const active = and(eq(tasks.userId, userId), isNull(tasks.deletedAt));
  const listed = await db.select({ status: tasks.status }).from(tasks).where(active);
  const statuses = new Set(listed.map((task) => task.status));
  const summary = emptyTaskSummary();

  for (const status of statuses) {
    const [row] = await db.select({ total: count() }).from(tasks)
      .where(and(active, eq(tasks.status, status)));
    summary[status] = row?.total ?? 0;
  }
  return summary;
}

/** A true N+1 example: load ids once, then fetch each task's status separately. */
export async function summaryWithNPlusOne(
  { db }: Db,
  userId: number,
): Promise<TaskSummary> {
  const active = and(eq(tasks.userId, userId), isNull(tasks.deletedAt));
  const listed = await db.select({ id: tasks.id }).from(tasks).where(active);
  const summary = emptyTaskSummary();

  for (const task of listed) {
    const [row] = await db.select({ status: tasks.status }).from(tasks)
      .where(and(active, eq(tasks.id, task.id)));
    if (row) summary[row.status]++;
  }
  return summary;
}

async function runComparison() {
  const output: string[] = [];
  const report = (line: string) => {
    output.push(line);
    console.log(line);
  };

  report("Bonus 3: summary-query comparison (temporary databases)");
  report("Counts include summary queries only; setup and authentication are excluded.");

  const statuses = ["todo", "in-progress", "done"] as const;
  const methods = [
    ["per-status", summaryByStatusQueries],
    ["N+1", summaryWithNPlusOne],
    ["GROUP BY", getTaskSummary],
  ] as const;

  for (const activeCount of [3, 12]) {
    const file = await Deno.makeTempFile({ suffix: ".db" });
    const logger = new QueryRecorder();
    const database = createDb(`file:${file}`, logger);

    try {
      await migrate(database);
      const [owner, other] = await database.db.insert(users).values([
        { email: "owner@example.com", passwordHash: "unused-demo-hash" },
        { email: "other@example.com", passwordHash: "unused-demo-hash" },
      ]).returning();

      await database.db.insert(tasks).values([
        ...Array.from({ length: activeCount }, (_, index) => ({
          userId: owner.id,
          title: `Task ${index + 1}`,
          status: statuses[index % statuses.length],
        })),
        { userId: owner.id, title: "Deleted task", status: "done", deletedAt: 1 },
        { userId: other.id, title: "Other user's task", status: "done" },
      ]);

      const expected = {
        todo: activeCount / 3,
        "in-progress": activeCount / 3,
        done: activeCount / 3,
      };
      report(`\nActive own tasks: ${activeCount}`);

      for (const [name, method] of methods) {
        logger.clear();
        const result = await method(database, owner.id);
        assertEquals(result, expected);
        report(`${name}: ${logger.entries.length} queries; ${JSON.stringify(result)}`);

        for (const [index, entry] of logger.entries.entries()) {
          report(`${index + 1}. ${entry.query}`);
          report(`   params: ${JSON.stringify(entry.params)}`);
        }
      }
    } finally {
      database.client.close();
    }
  }

  if (Deno.args.includes("--save")) {
    const directory = new URL("../evidence/", import.meta.url);
    await Deno.mkdir(directory, { recursive: true });
    await Deno.writeTextFile(
      new URL("bonus3-summary.txt", directory),
      `${output.join("\n")}\n`,
    );
  }
}

if (import.meta.main) await runComparison();
