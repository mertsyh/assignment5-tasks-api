// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals } from "@std/assert";
import {
  QueryRecorder,
  summaryByStatusQueries,
  summaryWithNPlusOne,
} from "../scripts/compare-summary.ts";
import { createApp } from "../src/app.ts";
import { createSession } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";
import { tasks, users } from "../src/schema.ts";
import { getTaskSummary } from "../src/summary.ts";

async function summaryFixture() {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const logger = new QueryRecorder();
  const database = createDb(`file:${file}`, logger);
  await migrate(database);
  const [owner, other] = await database.db.insert(users).values([
    { email: "owner@example.com", passwordHash: "unused-summary-test-hash" },
    { email: "other@example.com", passwordHash: "unused-summary-test-hash" },
  ]).returning();
  const token = await createSession(database, owner.id);
  return { database, logger, owner, other, app: createApp(database), token };
}

Deno.test("summary rejects missing and unknown tokens", async () => {
  const { database, app } = await summaryFixture();

  try {
    const headers: HeadersInit[] = [{}, { authorization: "Bearer unknown-token" }];
    for (const attempt of headers) {
      const response = await app.request("/api/me/summary", { headers: attempt });
      assertEquals(response.status, 401);
      assertEquals(await response.json(), { error: "unauthorized", issues: [] });
    }
  } finally {
    database.client.close();
  }
});

Deno.test("summary returns all statuses as zero when the user has no tasks", async () => {
  const { database, app, token } = await summaryFixture();

  try {
    const response = await app.request("/api/me/summary", {
      headers: { authorization: `Bearer ${token}` },
    });
    assertEquals(response.status, 200);
    assertEquals(await response.json(), { todo: 0, "in-progress": 0, done: 0 });
  } finally {
    database.client.close();
  }
});

Deno.test("summary counts only own active tasks and changes after delete and restore", async () => {
  const { database, app, owner, other, token } = await summaryFixture();

  try {
    const inserted = await database.db.insert(tasks).values([
      { userId: owner.id, title: "Todo one", status: "todo" },
      { userId: owner.id, title: "Todo two", status: "todo" },
      { userId: owner.id, title: "In progress", status: "in-progress" },
      { userId: owner.id, title: "Done", status: "done" },
      { userId: owner.id, title: "Deleted done", status: "done", deletedAt: 1 },
      { userId: other.id, title: "Other done", status: "done" },
    ]).returning();
    const done = inserted.find((task) => task.title === "Done");
    assert(done);
    const headers = { authorization: `Bearer ${token}` };

    const before = await app.request("/api/me/summary", { headers });
    assertEquals(before.status, 200);
    assertEquals(await before.json(), { todo: 2, "in-progress": 1, done: 1 });

    const deleted = await app.request(`/api/tasks/${done.id}`, {
      method: "DELETE",
      headers,
    });
    assertEquals(deleted.status, 200);

    const afterDelete = await app.request("/api/me/summary", { headers });
    assertEquals(afterDelete.status, 200);
    assertEquals(await afterDelete.json(), { todo: 2, "in-progress": 1, done: 0 });

    const restored = await app.request(`/api/tasks/${done.id}/restore`, {
      method: "POST",
      headers,
    });
    assertEquals(restored.status, 200);

    const afterRestore = await app.request("/api/me/summary", { headers });
    assertEquals(afterRestore.status, 200);
    assertEquals(await afterRestore.json(), { todo: 2, "in-progress": 1, done: 1 });
  } finally {
    database.client.close();
  }
});

Deno.test("summary includes the welcome task from registration", async () => {
  const { database, app } = await summaryFixture();

  try {
    const registered = await app.request("/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "new@example.com", password: "test-password-123" }),
    });
    assertEquals(registered.status, 201);
    const user: unknown = await registered.json();
    assert(user !== null && typeof user === "object");
    assert("id" in user && typeof user.id === "number");
    const token = await createSession(database, user.id);

    const response = await app.request("/api/me/summary", {
      headers: { authorization: `Bearer ${token}` },
    });
    assertEquals(response.status, 200);
    assertEquals(await response.json(), { todo: 1, "in-progress": 0, done: 0 });
  } finally {
    database.client.close();
  }
});

Deno.test("summary strategies agree while N+1 grows and GROUP BY stays at one query", async () => {
  const statuses = ["todo", "in-progress", "done"] as const;

  for (const activeCount of [3, 12]) {
    const { database, logger, owner, other } = await summaryFixture();

    try {
      await database.db.insert(tasks).values([
        ...Array.from({ length: activeCount }, (_, index) => ({
          userId: owner.id,
          title: `Task ${index}`,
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

      logger.clear();
      assertEquals(await summaryByStatusQueries(database, owner.id), expected);
      assertEquals(logger.entries.length, 4);

      logger.clear();
      assertEquals(await summaryWithNPlusOne(database, owner.id), expected);
      assertEquals(logger.entries.length, activeCount + 1);

      logger.clear();
      assertEquals(await getTaskSummary(database, owner.id), expected);
      assertEquals(logger.entries.length, 1);
      assert(logger.entries[0].query.toLowerCase().includes("group by"));
    } finally {
      database.client.close();
    }
  }
});
