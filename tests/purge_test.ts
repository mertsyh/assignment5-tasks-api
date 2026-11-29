// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals, assertRejects } from "@std/assert";
import { eq } from "drizzle-orm";
import { AttachmentStore } from "../src/attachments.ts";
import { createApp } from "../src/app.ts";
import { signToken } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";
import { purgeOldDone, runPurgeJob } from "../src/purge.ts";
import { tasks, users } from "../src/schema.ts";
import { TaskSocketHub } from "../src/websocket.ts";
import { TaskSocketClient, withTimeout } from "../scripts/websocket-client.ts";

const now = 2_000_000_000;
const day = 86400;
const secret = "purge-test-secret-at-least-32-bytes";
async function fixture() {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const directory = await Deno.makeTempDir();
  const database = createDb(`file:${file}`);
  await migrate(database);
  const [owner, other] = await database.db.insert(users).values([
    { email: "purge-owner@example.com", passwordHash: "unused-test-hash" },
    { email: "purge-other@example.com", passwordHash: "unused-test-hash" },
  ]).returning();
  return { database, directory, owner, other };
}

Deno.test("purge uses completion time, preserves boundary and unknown dates, and is idempotent", async () => {
  const f = await fixture();
  try {
    const inserted = await f.database.db.insert(tasks).values([
      {
        userId: f.owner.id,
        title: "Old done",
        status: "done",
        completedAt: now - 31 * day,
      },
      {
        userId: f.owner.id,
        title: "Old archived done",
        status: "done",
        completedAt: now - 31 * day,
        deletedAt: now,
      },
      {
        userId: f.other.id,
        title: "Other old done",
        status: "done",
        completedAt: now - 40 * day,
      },
      {
        userId: f.owner.id,
        title: "Exact boundary",
        status: "done",
        completedAt: now - 30 * day,
      },
      {
        userId: f.owner.id,
        title: "Recent completion, old creation",
        status: "done",
        createdAt: now - 100 * day,
        completedAt: now - day,
      },
      {
        userId: f.owner.id,
        title: "Old todo",
        status: "todo",
        createdAt: now - 100 * day,
        completedAt: now - 40 * day,
      },
      {
        userId: f.owner.id,
        title: "In progress",
        status: "in-progress",
        completedAt: now - 40 * day,
      },
      { userId: f.owner.id, title: "Unknown completion", status: "done" },
    ]).returning();
    const beforeUsers = await f.database.db.select().from(users);
    assertEquals(await purgeOldDone(f.database, 30, { now }), 3);
    assertEquals(
      await f.database.db.select().from(tasks).orderBy(tasks.id),
      inserted.slice(3),
    );
    assertEquals(await purgeOldDone(f.database, 30, { now }), 0);
    assertEquals(
      await f.database.db.select().from(tasks).orderBy(tasks.id),
      inserted.slice(3),
    );
    assertEquals(await f.database.db.select().from(users), beforeUsers);
  } finally {
    f.database.client.close();
  }
});

Deno.test("purge supports another day limit and refuses invalid limits without deleting", async () => {
  const f = await fixture();
  try {
    const inserted = await f.database.db.insert(tasks).values({
      userId: f.owner.id,
      title: "Two-day completion",
      status: "done",
      completedAt: now - 2 * day,
    }).returning();
    for (const days of [0, -1, 1.5, NaN, Infinity]) {
      await assertRejects(() => purgeOldDone(f.database, days, { now }), RangeError);
    }
    await assertRejects(() => purgeOldDone(f.database, 1, { now: NaN }), RangeError);
    assertEquals(await f.database.db.select().from(tasks), inserted);
    assertEquals(await purgeOldDone(f.database, 3, { now }), 0);
    assertEquals(await purgeOldDone(f.database, 1, { now }), 1);
  } finally {
    f.database.client.close();
  }
});

Deno.test("purge job removes attachment files and logs the actual removed count", async () => {
  const f = await fixture();
  try {
    const attachments = new AttachmentStore(f.directory);
    const name = await attachments.save(
      new File([new Uint8Array([1, 2])], "a.png"),
      "image/png",
    );
    await f.database.db.insert(tasks).values({
      userId: f.owner.id,
      title: "Old attachment",
      status: "done",
      completedAt: now - 31 * day,
      attachment: name,
    });
    const logs: string[] = [];
    const options = {
      now,
      attachments,
      writeLog: (line: string) => {
        logs.push(line);
      },
    };
    assertEquals(await runPurgeJob(f.database, 30, options), 1);
    await assertRejects(() => attachments.read(name), Deno.errors.NotFound);
    assertEquals(await runPurgeJob(f.database, 30, options), 0);
    assertEquals(logs.map((line) => JSON.parse(line)), [{ job: "purge", removed: 1 }, {
      job: "purge",
      removed: 0,
    }]);
  } finally {
    f.database.client.close();
  }
});

Deno.test("failed purge leaves database rows and attachment files intact", async () => {
  const f = await fixture();
  try {
    const attachments = new AttachmentStore(f.directory);
    const name = await attachments.save(
      new File([new Uint8Array([1])], "a.png"),
      "image/png",
    );
    const inserted = await f.database.db.insert(tasks).values({
      userId: f.owner.id,
      title: "Must remain",
      status: "done",
      completedAt: now - 31 * day,
      attachment: name,
    }).returning();
    await f.database.client.execute(`CREATE TRIGGER fail_purge BEFORE DELETE ON tasks
      BEGIN SELECT RAISE(ABORT, 'forced purge failure'); END`);
    await assertRejects(() => purgeOldDone(f.database, 30, { now, attachments }));
    assertEquals(await f.database.db.select().from(tasks), inserted);
    assertEquals((await attachments.read(name)).bytes, new Uint8Array([1]));
  } finally {
    f.database.client.close();
  }
});

Deno.test("API completion timestamps survive edits and restore, reset on reopen, and ignore client dates", async () => {
  const f = await fixture();
  try {
    const app = createApp(f.database, secret, () => {}, f.directory);
    const headers = {
      "content-type": "application/json",
      authorization: `Bearer ${await signToken(f.owner.id, secret)}`,
    };
    const before = Math.floor(Date.now() / 1000);
    const created = await app.request("/api/tasks", {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "Done on creation", status: "done", completedAt: 1 }),
    });
    assertEquals(created.status, 201);
    const task = await created.json();
    assert(
      task.completedAt >= before && task.completedAt <= Math.floor(Date.now() / 1000),
    );
    await f.database.db.update(tasks).set({ completedAt: now - 31 * day }).where(
      eq(tasks.id, task.id),
    );
    const update = async (status: string) =>
      await (await app.request(`/api/tasks/${task.id}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ title: "Edited", status }),
      })).json();
    assertEquals((await update("done")).completedAt, now - 31 * day);
    assertEquals((await update("todo")).completedAt, null);
    const completed = await update("done");
    assert(completed.completedAt >= before);
    await app.request(`/api/tasks/${task.id}`, { method: "DELETE", headers });
    const restored = await (await app.request(`/api/tasks/${task.id}/restore`, {
      method: "POST",
      headers,
    })).json();
    assertEquals(restored.completedAt, completed.completedAt);
    assertEquals((await update("in-progress")).completedAt, null);
    await f.database.db.update(tasks).set({ status: "done", completedAt: null }).where(
      eq(tasks.id, task.id),
    );
    assert((await update("done")).completedAt >= before);
  } finally {
    f.database.client.close();
  }
});

Deno.test("purge broadcasts deletions only to the owner's WebSocket clients", async () => {
  const f = await fixture();
  const hub = new TaskSocketHub();
  const app = createApp(f.database, secret, () => {}, f.directory, hub);
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, app.fetch);
  const base = `http://127.0.0.1:${server.addr.port}`;
  const token = await signToken(f.owner.id, secret);
  const otherToken = await signToken(f.other.id, secret);
  const clients = [token, otherToken].map((auth) =>
    new TaskSocketClient(
      `${base.replace("http:", "ws:")}/ws?token=${encodeURIComponent(auth)}`,
    )
  );
  try {
    await Promise.all(clients.map((client) => withTimeout(client.opened)));
    const [old] = await f.database.db.insert(tasks).values({
      userId: f.owner.id,
      title: "Old live task",
      status: "done",
      completedAt: now - 31 * day,
    }).returning();
    assertEquals(await purgeOldDone(f.database, 30, { now, sockets: hub }), 1);
    assertEquals(await clients[0].next(), {
      type: "deleted",
      task: { ...old, deletedAt: now },
    });
    const response = await fetch(`${base}/api/tasks`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${otherToken}`,
      },
      body: JSON.stringify({ title: "Other barrier" }),
    });
    const task = await response.json();
    assertEquals(await clients[1].next(), { type: "created", task });
    assertEquals(clients[0].messages.length, 1);
    assertEquals(clients[1].messages.length, 1);
  } finally {
    await Promise.all(clients.map((client) => client.close()));
    hub.closeAll();
    await server.shutdown();
    f.database.client.close();
  }
});
