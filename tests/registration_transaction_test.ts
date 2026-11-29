// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals, assertObjectMatch } from "@std/assert";
import { checkPassword } from "../src/auth.ts";
import { tasks, users } from "../src/schema.ts";
import { freshDatabaseApp } from "./helpers.ts";

const registration = {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    email: "welcome@example.com",
    password: "test-password-123",
  }),
};

Deno.test("registration commits one user and one welcome task, including on duplicate retry", async () => {
  const { app, database } = await freshDatabaseApp();

  try {
    const response = await app.request("/auth/register", registration);
    assertEquals(response.status, 201);
    assertEquals(await response.json(), { id: 1, email: "welcome@example.com" });

    const savedUsers = await database.db.select().from(users);
    assertEquals(savedUsers.length, 1);
    assert(await checkPassword("test-password-123", savedUsers[0].passwordHash));

    const savedTasks = await database.db.select().from(tasks);
    assertEquals(savedTasks.length, 1);
    assertObjectMatch(savedTasks[0], {
      userId: savedUsers[0].id,
      title: "Welcome! Add your first study task",
      status: "todo",
      deletedAt: null,
    });

    const duplicate = await app.request("/auth/register", registration);
    assertEquals(duplicate.status, 409);
    assertEquals(await database.db.select().from(users), savedUsers);
    assertEquals(await database.db.select().from(tasks), savedTasks);
  } finally {
    database.client.close();
  }
});

Deno.test("a failing welcome insert rolls registration back and permits a later retry", async () => {
  const { app, database } = await freshDatabaseApp();

  try {
    // Fail the second INSERT through SQLite itself, rather than mocking the transaction.
    await database.client.execute(`
      CREATE TRIGGER fail_welcome BEFORE INSERT ON tasks
      BEGIN
        SELECT RAISE(ABORT, 'forced welcome-task failure');
      END
    `);

    const response = await app.request("/auth/register", registration);
    assertEquals(response.status, 500);
    assertEquals(await response.json(), {
      error: "internal server error",
      issues: [],
      requestId: response.headers.get("x-request-id"),
    });
    assertEquals(await database.db.select().from(users), []);
    assertEquals(await database.db.select().from(tasks), []);

    await database.client.execute("DROP TRIGGER fail_welcome");

    const retry = await app.request("/auth/register", registration);
    assertEquals(retry.status, 201);
    assertEquals((await database.db.select().from(users)).length, 1);
    assertEquals((await database.db.select().from(tasks)).length, 1);
  } finally {
    database.client.close();
  }
});
