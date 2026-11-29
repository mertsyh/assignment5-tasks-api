// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals } from "@std/assert";
import { and, asc, eq, isNull } from "drizzle-orm";
import { createDb, type Db, migrate } from "../src/db.ts";
import { tasks, users } from "../src/schema.ts";

const userCount = 20;
const taskCount = 20_000;
const ownerId = 2;
const status = "done";

async function seedBenchmark({ db }: Db) {
  await db.insert(users).values(
    Array.from({ length: userCount }, (_, index) => ({
      id: index + 1,
      email: `index-demo-${index + 1}@example.com`,
      passwordHash: "unused-benchmark-hash",
      createdAt: 1700000000,
    })),
  );

  const statuses = ["todo", "in-progress", "done"] as const;
  // Interleave owners; every owner has 1,000 tasks across all three statuses.
  for (let start = 0; start < taskCount; start += 100) {
    await db.insert(tasks).values(
      Array.from({ length: 100 }, (_, offset) => {
        const index = start + offset;
        const ownTask = Math.floor(index / userCount);
        return {
          id: index + 1,
          userId: index % userCount + 1,
          title: `Benchmark task ${index + 1}`,
          status: statuses[ownTask % statuses.length],
          deletedAt: ownTask % 10 === 0 ? 1700000001 : null,
          createdAt: 1700000000,
        };
      }),
    );
  }
}

type Statement = { sql: string; args: (number | string)[] };

async function measure(
  { client }: Db,
  statement: Statement,
  warmups: number,
  repetitions: number,
) {
  const plan = await client.execute({
    sql: `EXPLAIN QUERY PLAN ${statement.sql}`,
    args: statement.args,
  });
  for (let i = 0; i < warmups; i++) await client.execute(statement);

  const samplesMs: number[] = [];
  for (let i = 0; i < repetitions; i++) {
    const start = performance.now();
    await client.execute(statement);
    samplesMs.push(performance.now() - start);
  }
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const medianMs = sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];

  // Fetching and hashing evidence is outside the measured interval.
  const result = await client.execute(statement);
  const rows = [...result.rows].sort((a, b) => Number(a.id) - Number(b.id));
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(rows)),
  );
  const sha256 = Array.from(
    new Uint8Array(hash),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");

  return {
    plan: plan.rows.map((row) => String(row.detail)),
    medianMs,
    minMs: sorted[0],
    maxMs: sorted[sorted.length - 1],
    samplesMs,
    sha256,
    rows,
  };
}

export async function compareIndexes(warmups = 20, repetitions = 100) {
  assert(Number.isInteger(warmups) && warmups >= 0);
  assert(Number.isInteger(repetitions) && repetitions > 0);

  // There is deliberately no DATABASE_URL option: DROP INDEX is temporary-only.
  const file = await Deno.makeTempFile({ prefix: "bonus4-", suffix: ".db" });
  const database = createDb(`file:${file}`);
  try {
    await migrate(database);
    await database.client.execute("DROP INDEX idx_tasks_user_status");
    await seedBenchmark(database);

    const apiQuery = database.db.select().from(tasks).where(and(
      eq(tasks.userId, ownerId),
      isNull(tasks.deletedAt),
      eq(tasks.status, status),
    )).orderBy(asc(tasks.id)).limit(20).offset(20).toSQL();

    const queries: { name: string; statement: Statement }[] = [
      {
        name: "Handout: all tasks for user 2 with status done",
        statement: {
          sql: "SELECT * FROM tasks WHERE user_id = ? AND status = ?",
          args: [ownerId, status],
        },
      },
      {
        name: "API list: active tasks, page 2, limit 20, status done",
        statement: { sql: apiQuery.sql, args: [ownerId, status, 20, 20] },
      },
    ];
    assertEquals(apiQuery.params, queries[1].statement.args);

    const before = [];
    for (const query of queries) {
      before.push(await measure(database, query.statement, warmups, repetitions));
    }

    // Reapply the generated index SQL, not a separate handwritten definition.
    const migration = await Deno.readTextFile(
      new URL("../drizzle/0003_add_task_user_status_index.sql", import.meta.url),
    );
    await database.client.execute(migration);

    const results = [];
    for (const [index, query] of queries.entries()) {
      const after = await measure(database, query.statement, warmups, repetitions);
      assertEquals(after.rows, before[index].rows);
      assertEquals(after.sha256, before[index].sha256);
      assert(before[index].plan.some((detail) => detail.includes("SCAN tasks")));
      assert(
        after.plan.some((detail) =>
          detail.includes("SEARCH tasks USING INDEX idx_tasks_user_status")
        ),
      );
      results.push({ ...query, before: before[index], after });
    }

    return { userCount, taskCount, warmups, repetitions, results };
  } finally {
    // Avoid immediate file deletion on Windows while native SQLite locks settle.
    database.client.close();
  }
}

async function main() {
  const comparison = await compareIndexes();
  const lines = [
    "Bonus 4: Indexes and EXPLAIN (isolated temporary database)",
    `Recorded: ${new Date().toISOString()}`,
    `Deno ${Deno.version.deno}; ${Deno.build.os}/${Deno.build.arch}; local libSQL/SQLite`,
    `Dataset: ${comparison.userCount} users; ${comparison.taskCount} tasks; fixed ids and timestamps.`,
    "Each user has 1,000 tasks; statuses cycle per user; every tenth task is soft-deleted.",
    `Each phase/query: ${comparison.warmups} warmups, ${comparison.repetitions} measured executions.`,
    "Wall time includes client.execute and row materialization; excludes setup, EXPLAIN, hashing and authentication.",
    "No-index phase runs first; timings depend on the machine and cache, not a guaranteed speedup.",
    "Only the temporary database loses/recreates the index; tasks.db is never opened.",
  ];
  for (const result of comparison.results) {
    lines.push("", result.name, result.statement.sql);
    lines.push(`params: ${JSON.stringify(result.statement.args)}`);
    for (const phase of ["before", "after"] as const) {
      const measurement = result[phase];
      lines.push(`${phase}: ${measurement.plan.join("; ")}`);
      lines.push(
        `${phase}: median ${measurement.medianMs.toFixed(4)} ms; min ${
          measurement.minMs.toFixed(4)
        } ms; max ${measurement.maxMs.toFixed(4)} ms`,
        `${phase}: ${measurement.rows.length} rows; SHA-256 ${measurement.sha256}`,
        `${phase} samples (ms): ${JSON.stringify(measurement.samplesMs)}`,
      );
    }
    lines.push(
      "Verified identical full rows before/after (sorted by id for comparison).",
    );
  }
  const output = `${lines.join("\n")}\n`;
  console.log(output);
  if (Deno.args.includes("--save")) {
    const directory = new URL("../evidence/", import.meta.url);
    await Deno.mkdir(directory, { recursive: true });
    await Deno.writeTextFile(new URL("bonus4-indexes.txt", directory), output);
  }
}

if (import.meta.main) await main();
