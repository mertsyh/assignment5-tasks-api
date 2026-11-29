// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals } from "@std/assert";
import { eq } from "drizzle-orm";
import { createApp } from "../src/app.ts";
import { signToken } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";
import { purgeOldDone } from "../src/purge.ts";
import { tasks, users } from "../src/schema.ts";
import { TASK_CACHE_TTL_MS, TaskCache } from "../src/task-cache.ts";
import { QueryRecorder } from "../scripts/compare-summary.ts";

const secret = "cache-test-secret-at-least-32-bytes";
async function fixture() {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const directory = await Deno.makeTempDir();
  const logger = new QueryRecorder();
  const database = createDb(`file:${file}`, logger);
  await migrate(database);
  const kv = await Deno.openKv(":memory:");
  let clock = Date.now();
  const cache = new TaskCache(kv, file, () => clock);
  const [owner, other] = await database.db.insert(users).values([
    { email: "cache-owner@example.com", passwordHash: "unused-test-hash" },
    { email: "cache-other@example.com", passwordHash: "unused-test-hash" },
  ]).returning();
  const [task] = await database.db.insert(tasks).values({
    userId: owner.id,
    title: "Cached task",
  }).returning();
  const app = createApp(
    database,
    secret,
    () => {},
    directory,
    undefined,
    undefined,
    cache,
  );
  const headers = {
    "content-type": "application/json",
    authorization: `Bearer ${await signToken(owner.id, secret)}`,
  };
  const path = `/api/tasks/${task.id}`;
  const get = () => app.request(path, { headers });
  const load = async () =>
    (await database.db.select().from(tasks).where(eq(tasks.id, task.id)))[0];
  let kvClosed = false;
  const closeKv = () => {
    if (!kvClosed) {
      kv.close();
      kvClosed = true;
    }
  };
  const close = () => {
    closeKv();
    database.client.close();
  };
  logger.clear();
  return {
    database,
    kv,
    cache,
    file,
    owner,
    other,
    task,
    app,
    headers,
    path,
    get,
    load,
    logger,
    close,
    closeKv,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

Deno.test("task cache miss uses one SQL query and hit uses none", async () => {
  const f = await fixture();
  try {
    const miss = await f.get();
    assertEquals(miss.status, 200);
    assertEquals(await miss.json(), f.task);
    assertEquals(f.logger.entries.length, 1);
    f.logger.clear();
    assertEquals(await (await f.get()).json(), f.task);
    assertEquals(f.logger.entries.length, 0);
    const entry = await f.kv.get<{ task: typeof f.task; expiresAt: number }>([
      "task",
      f.file,
      f.owner.id,
      f.task.id,
    ]);
    assertEquals(entry.value?.task, f.task);
    assert(entry.value!.expiresAt > 0);
  } finally {
    f.close();
  }
});

Deno.test("task cache keys isolate users and databases and missing rows are not cached", async () => {
  const f = await fixture();
  try {
    await f.get();
    const otherHeaders = {
      authorization: `Bearer ${await signToken(f.other.id, secret)}`,
    };
    const denied = await f.app.request(f.path, { headers: otherHeaders });
    assertEquals(denied.status, 404);
    assertEquals((await f.kv.get(["task", f.file, f.other.id, f.task.id])).value, null);
    assertEquals(
      (await f.app.request("/api/tasks/99999", { headers: f.headers })).status,
      404,
    );
    assertEquals((await f.kv.get(["task", f.file, f.owner.id, 99999])).value, null);
    const anotherDatabase = new TaskCache(f.kv, "another-database");
    let loads = 0;
    assertEquals(
      await anotherDatabase.get(f.owner.id, f.task.id, () => {
        loads++;
        return Promise.resolve(undefined);
      }),
      undefined,
    );
    assertEquals(loads, 1);
  } finally {
    f.close();
  }
});

Deno.test("task update invalidates the cached title and next read loads current data", async () => {
  const f = await fixture();
  try {
    await f.get();
    const updated = await f.app.request(f.path, {
      method: "PUT",
      headers: f.headers,
      body: JSON.stringify({ title: "Updated title" }),
    });
    assertEquals(updated.status, 200);
    assertEquals((await f.kv.get(["task", f.file, f.owner.id, f.task.id])).value, null);
    f.logger.clear();
    assertEquals((await (await f.get()).json()).title, "Updated title");
    assertEquals(f.logger.entries.length, 1);
    f.logger.clear();
    await f.get();
    assertEquals(f.logger.entries.length, 0);
  } finally {
    f.close();
  }
});

Deno.test("delete and restore cannot return an old cached task", async () => {
  const f = await fixture();
  try {
    await f.get();
    assertEquals(
      (await f.app.request(f.path, { method: "DELETE", headers: f.headers })).status,
      200,
    );
    assertEquals((await f.get()).status, 404);
    assertEquals(
      (await f.app.request(`${f.path}/restore`, { method: "POST", headers: f.headers }))
        .status,
      200,
    );
    const restored = await f.get();
    assertEquals(restored.status, 200);
    assertEquals((await restored.json()).deletedAt, null);
  } finally {
    f.close();
  }
});

Deno.test("attachment upload and cron purge invalidate the same task cache", async () => {
  const f = await fixture();
  try {
    await f.get();
    const body = new FormData();
    body.set(
      "file",
      new File([new Uint8Array([137, 80, 78, 71])], "a.png", { type: "image/png" }),
    );
    const upload = await f.app.request(`${f.path}/attachment`, {
      method: "POST",
      headers: { authorization: f.headers.authorization },
      body,
    });
    assertEquals(upload.status, 200);
    const uploaded = await upload.json();
    assertEquals((await (await f.get()).json()).attachment, uploaded.attachment);
    const now = Math.floor(Date.now() / 1000);
    await f.database.db.update(tasks).set({
      status: "done",
      completedAt: now - 31 * 86400,
    }).where(eq(tasks.id, f.task.id));
    assertEquals(await purgeOldDone(f.database, 30, { now, cache: f.cache }), 1);
    assertEquals((await f.get()).status, 404);
  } finally {
    f.close();
  }
});

Deno.test("logical expiry at 60 seconds reloads SQLite even if KV has not physically deleted the entry", async () => {
  const f = await fixture();
  try {
    await f.get();
    await f.database.db.update(tasks).set({ title: "Changed outside API" }).where(
      eq(tasks.id, f.task.id),
    );
    f.advance(TASK_CACHE_TTL_MS - 1);
    f.logger.clear();
    assertEquals((await (await f.get()).json()).title, "Cached task");
    assertEquals(f.logger.entries.length, 0);
    f.advance(1);
    assertEquals((await (await f.get()).json()).title, "Changed outside API");
    assertEquals(f.logger.entries.length, 1);
  } finally {
    f.close();
  }
});

Deno.test("invalidation prevents a slow previous read from refilling the cache with stale data", async () => {
  const f = await fixture();
  try {
    let release!: () => void;
    let loaded!: () => void;
    const ready = new Promise<void>((resolve) => {
      loaded = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const oldRead = f.cache.get(f.owner.id, f.task.id, async () => {
      const task = await f.load();
      loaded();
      await gate;
      return task;
    });
    await ready;
    await f.database.db.update(tasks).set({ title: "New version" }).where(
      eq(tasks.id, f.task.id),
    );
    await f.cache.invalidate(f.owner.id, f.task.id);
    release();
    await oldRead;
    assertEquals((await f.kv.get(["task", f.file, f.owner.id, f.task.id])).value, null);
    assertEquals((await (await f.get()).json()).title, "New version");
  } finally {
    f.close();
  }
});

Deno.test("cache failures fall back to SQLite and a new cache instance does not reuse old entries", async () => {
  const f = await fixture();
  try {
    await f.get();
    await f.database.db.update(tasks).set({ title: "After restart" }).where(
      eq(tasks.id, f.task.id),
    );
    const restarted = new TaskCache(f.kv, f.file);
    assertEquals(
      (await restarted.get(f.owner.id, f.task.id, f.load))?.title,
      "After restart",
    );
    f.closeKv();
    await f.cache.invalidate(f.owner.id, f.task.id);
    f.logger.clear();
    assertEquals((await (await f.get()).json()).title, "After restart");
    assertEquals(f.logger.entries.length, 1);
  } finally {
    f.close();
  }
});
