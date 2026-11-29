// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals } from "@std/assert";
import { eq } from "drizzle-orm";
import { createSession } from "../src/auth.ts";
import { tasks, users } from "../src/schema.ts";
import { freshDatabaseApp } from "./helpers.ts";

Deno.test("soft delete retains the row and metadata and rejects further changes", async () => {
  const { app, database } = await freshDatabaseApp();

  try {
    const [user] = await database.db.insert(users).values({
      email: "storage@example.com",
      passwordHash: "unused-in-this-storage-test",
    }).returning();
    assert(user);

    const [original] = await database.db.insert(tasks).values({
      userId: user.id,
      title: "Keep all task metadata",
      courseCode: "SEN0415",
      dueDate: "2030-12-01",
      status: "done",
      priority: "high",
    }).returning();
    assert(original);

    const token = await createSession(database, user.id);
    const headers = {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    };
    const path = `/api/tasks/${original.id}`;

    const removed = await app.request(path, { method: "DELETE", headers });
    assertEquals(removed.status, 200);
    assertEquals(await removed.json(), { ok: true });

    const [deleted] = await database.db.select().from(tasks).where(
      eq(tasks.id, original.id),
    );
    assert(deleted);
    assert(deleted.deletedAt !== null && Number.isInteger(deleted.deletedAt));
    assert(deleted.deletedAt > 0);
    assertEquals({ ...deleted, deletedAt: null }, original);

    const secondDelete = await app.request(path, { method: "DELETE", headers });
    assertEquals(secondDelete.status, 404);

    const update = await app.request(path, {
      method: "PUT",
      headers,
      body: JSON.stringify({ title: "Forbidden update" }),
    });
    assertEquals(update.status, 404);
    assertEquals(
      await database.db.select().from(tasks).where(eq(tasks.id, original.id)),
      [deleted],
    );
  } finally {
    database.client.close();
  }
});
