// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals } from "@std/assert";
import { compareIndexes } from "../scripts/compare-indexes.ts";
import { createDb, migrate } from "../src/db.ts";

Deno.test("migrations create the non-unique user/status index in the correct order", async () => {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const database = createDb(`file:${file}`);
  try {
    await migrate(database);
    await migrate(database);
    const list = await database.client.execute("PRAGMA index_list('tasks')");
    const index = list.rows.find((row) => row.name === "idx_tasks_user_status");
    assert(index);
    assertEquals(index.unique, 0);
    const columns = await database.client.execute(
      "PRAGMA index_info('idx_tasks_user_status')",
    );
    assertEquals(columns.rows.map((row) => row.name), ["user_id", "status"]);
  } finally {
    database.client.close();
  }
});

Deno.test("index changes the plan without changing filtered or paginated task results", async () => {
  // Test correctness and planner use; elapsed time is not a pass/fail condition.
  const comparison = await compareIndexes(1, 2);
  assertEquals(comparison.userCount, 20);
  assertEquals(comparison.taskCount, 20_000);
  const [handout, api] = comparison.results;
  assertEquals(handout.after.rows.length, 333);
  assert(handout.after.rows.every((row) => row.user_id === 2 && row.status === "done"));

  const active = handout.after.rows.filter((row) => row.deleted_at === null);
  assertEquals(active.length, 300);
  assertEquals(api.after.rows.length, 20);
  assert(api.after.rows.every((row) => row.deleted_at === null));
  assertEquals(
    api.after.rows.map((row) => row.id),
    active.slice(20, 40).map((row) => row.id),
  );
  for (const result of comparison.results) {
    assertEquals(result.before.rows, result.after.rows);
    assertEquals(result.before.plan, ["SCAN tasks"]);
    assert(
      result.after.plan.some((detail) =>
        detail.includes("USING INDEX idx_tasks_user_status")
      ),
    );
  }
});
