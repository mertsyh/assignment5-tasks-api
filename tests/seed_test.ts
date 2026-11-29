// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals, assertRejects } from "@std/assert";
import { demoEmails, demoPassword, seed } from "../scripts/seed.ts";
import { createApp } from "../src/app.ts";
import { hashPassword } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";
import { tasks, users } from "../src/schema.ts";

Deno.test("seed creates demo logins and 20 owned tasks and preserves rows on rerun", async () => {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const url = `file:${file}`;
  assertEquals(await seed(url, "test"), { usersCreated: 2, tasksCreated: 20 });
  const database = createDb(url);
  try {
    const beforeUsers = await database.db.select().from(users);
    const beforeTasks = await database.db.select().from(tasks);
    assertEquals(beforeUsers.length, 2);
    assertEquals(beforeTasks.length, 20);
    const app = createApp(database);
    for (const user of beforeUsers) {
      assert(user.passwordHash !== demoPassword);
      const response = await app.request("/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: user.email, password: demoPassword }),
      });
      assertEquals(response.status, 200);
      const { token } = await response.json();
      const listed = await app.request("/api/tasks", {
        headers: { authorization: `Bearer ${token}` },
      });
      assertEquals(listed.status, 200);
      const body = await listed.json();
      assertEquals(body.total, 10);
      assert(body.items.every((task: { userId: number }) => task.userId === user.id));
    }
    const beforeSessions = await database.client.execute(
      "SELECT * FROM sessions ORDER BY token",
    );
    assertEquals(await seed(url, "test"), { usersCreated: 0, tasksCreated: 0 });
    assertEquals(await database.db.select().from(users), beforeUsers);
    assertEquals(await database.db.select().from(tasks), beforeTasks);
    assertEquals(
      (await database.client.execute("SELECT * FROM sessions ORDER BY token")).rows,
      beforeSessions.rows,
    );
  } finally {
    database.client.close();
  }
});

Deno.test("seed keeps existing passwords and tasks, including other users' records", async () => {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const url = `file:${file}`;
  const database = createDb(url);
  try {
    await migrate(database);
    const existingUsers = await database.db.insert(users).values([
      { email: demoEmails[0], passwordHash: await hashPassword("ExistingSecret123!") },
      { email: "existing@example.com", passwordHash: "unchanged-test-hash" },
    ]).returning();
    const existingTasks = await database.db.insert(tasks).values(
      existingUsers.map((user) => ({
        userId: user.id,
        title: "Keep this task",
        courseCode: "SEN0415",
        dueDate: "2030-01-15",
      })),
    ).returning();
    assertEquals(await seed(url, "test"), { usersCreated: 1, tasksCreated: 10 });
    assertEquals((await database.db.select().from(users)).slice(0, 2), existingUsers);
    assertEquals((await database.db.select().from(tasks)).slice(0, 2), existingTasks);
  } finally {
    database.client.close();
  }
});

Deno.test("seed skips archived tasks but fills an existing demo account with no tasks", async () => {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const url = `file:${file}`;
  const database = createDb(url);
  try {
    await migrate(database);
    const existingUsers = await database.db.insert(users).values(
      demoEmails.map((email) => ({
        email,
        passwordHash: "preserved-test-hash",
      })),
    ).returning();
    const [archived] = await database.db.insert(tasks).values({
      userId: existingUsers[0].id,
      title: "Archived task",
      deletedAt: 1700000000,
    }).returning();
    assertEquals(await seed(url, "test"), { usersCreated: 0, tasksCreated: 10 });
    const allTasks = await database.db.select().from(tasks);
    assertEquals(allTasks.filter((task) => task.userId === existingUsers[0].id), [
      archived,
    ]);
    assertEquals(
      allTasks.filter((task) => task.userId === existingUsers[1].id).length,
      10,
    );
  } finally {
    database.client.close();
  }
});

Deno.test("production seed refuses before creating a database", async () => {
  const directory = await Deno.makeTempDir();
  const file = `${directory}/must-not-exist.db`;
  await assertRejects(() => seed(`file:${file}`, "production"), Error, "Seed refused");
  await assertRejects(() => seed(`file:${file}`, " Production "), Error, "Seed refused");
  await assertRejects(() => Deno.stat(file), Deno.errors.NotFound);
});
