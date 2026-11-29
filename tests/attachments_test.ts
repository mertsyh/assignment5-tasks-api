// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals, assertMatch } from "@std/assert";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { createApp } from "../src/app.ts";
import { MAX_ATTACHMENT_BYTES } from "../src/attachments.ts";
import { signToken } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";
import { tasks, users } from "../src/schema.ts";

const secret = "attachment-test-secret-at-least-32-bytes";
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

async function fixture() {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const root = await Deno.makeTempDir();
  const directory = join(root, "uploads");
  const database = createDb(`file:${file}`);
  await migrate(database);
  const [owner, other] = await database.db.insert(users).values([
    { email: "upload-owner@example.com", passwordHash: "unused-test-hash" },
    { email: "upload-other@example.com", passwordHash: "unused-test-hash" },
  ]).returning();
  const [task] = await database.db.insert(tasks).values({
    userId: owner.id,
    title: "Task with an image",
    courseCode: "SEN0415",
    dueDate: "2030-12-01",
  }).returning();
  const token = await signToken(owner.id, secret);
  const otherToken = await signToken(other.id, secret);
  const app = createApp(database, secret, () => {}, directory);
  const path = `/api/tasks/${task.id}/attachment`;
  const headers = { authorization: `Bearer ${token}` };
  const upload = (file?: File | string, url = path, auth: HeadersInit = headers) => {
    const body = new FormData();
    if (file !== undefined) body.set("file", file);
    return app.request(url, { method: "POST", headers: auth, body });
  };
  const files = async () => {
    const names: string[] = [];
    try {
      for await (const entry of Deno.readDir(directory)) names.push(entry.name);
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
    return names.sort();
  };
  return {
    app,
    database,
    root,
    directory,
    task,
    path,
    headers,
    otherToken,
    upload,
    files,
  };
}

Deno.test("PNG and JPEG upload/download preserve bytes and use generated names", async () => {
  const f = await fixture();
  try {
    let previous: string | null = null;
    for (const type of ["image/png", "image/jpeg"]) {
      const response = await f.upload(new File([png], "../../private.png", { type }));
      assertEquals(response.status, 200);
      const task = await response.json();
      assertMatch(task.attachment, /^[0-9a-f-]{36}\.(png|jpg)$/);
      assert(!task.attachment.includes("private"));
      assertEquals(task.id, f.task.id);
      assertEquals(task.courseCode, f.task.courseCode);
      assertEquals(task.dueDate, f.task.dueDate);
      if (previous) assert(task.attachment !== previous);
      assertEquals(await f.files(), [task.attachment]);
      const download = await f.app.request(f.path, { headers: f.headers });
      assertEquals(download.status, 200);
      assertEquals(download.headers.get("content-type"), type);
      assertEquals(download.headers.get("x-content-type-options"), "nosniff");
      assertEquals(download.headers.get("cache-control"), "no-store");
      assert(download.headers.get("x-request-id"));
      assertEquals(new Uint8Array(await download.arrayBuffer()), png);
      const saved = await f.database.db.select().from(tasks).where(
        eq(tasks.id, f.task.id),
      );
      assertEquals(saved[0].attachment, task.attachment);
      previous = task.attachment;
    }
  } finally {
    f.database.client.close();
  }
});

for (const failure of ["missing", "too-large", "wrong-type"]) {
  Deno.test(`attachment upload rejects ${failure} and leaves no file or metadata`, async () => {
    const f = await fixture();
    try {
      const file = failure === "missing"
        ? "not a file"
        : failure === "too-large"
        ? new File([new Uint8Array(MAX_ATTACHMENT_BYTES + 1)], "big.png", {
          type: "image/png",
        })
        : new File([png], "fake.png", { type: "text/plain" });
      const response = await f.upload(file);
      assertEquals(
        response.status,
        failure === "missing" ? 400 : failure === "too-large" ? 413 : 415,
      );
      assertEquals(await response.json(), {
        error: failure === "missing"
          ? "file required"
          : failure === "too-large"
          ? "too large"
          : "type not allowed",
        issues: [],
      });
      if (failure === "missing") assertEquals((await f.upload()).status, 400);
      assertEquals(await f.files(), []);
      assertEquals(await f.database.db.select().from(tasks), [f.task]);
    } finally {
      f.database.client.close();
    }
  });
}

Deno.test("attachment accepts exactly 1,000,000 bytes", async () => {
  const f = await fixture();
  try {
    const bytes = new Uint8Array(MAX_ATTACHMENT_BYTES);
    assertEquals(
      (await f.upload(new File([bytes], "boundary.jpg", { type: "image/jpeg" }))).status,
      200,
    );
    const response = await f.app.request(f.path, { headers: f.headers });
    assertEquals(new Uint8Array(await response.arrayBuffer()), bytes);
  } finally {
    f.database.client.close();
  }
});

Deno.test("attachments require authentication and ownership, even for admins", async () => {
  const f = await fixture();
  try {
    const image = () => new File([png], "a.png", { type: "image/png" });
    for (const method of ["GET", "POST"]) {
      const noAuth = method === "GET"
        ? await f.app.request(f.path)
        : await f.upload(image(), f.path, {});
      assertEquals(noAuth.status, 401);
      for (const token of [f.otherToken, await signToken(2, secret, "admin")]) {
        const headers = { authorization: `Bearer ${token}` };
        const denied = method === "GET"
          ? await f.app.request(f.path, { headers })
          : await f.upload(image(), f.path, headers);
        assertEquals(denied.status, 404);
        const body = await denied.json();
        assertEquals(body.requestId, denied.headers.get("x-request-id"));
      }
      const missing = "/api/tasks/99999/attachment";
      assertEquals(
        (method === "GET"
          ? await f.app.request(missing, { headers: f.headers })
          : await f.upload(image(), missing)).status,
        404,
      );
    }
    assertEquals(await f.files(), []);
    assertEquals(await f.database.db.select().from(tasks), [f.task]);
  } finally {
    f.database.client.close();
  }
});

Deno.test("missing attachment files return a traced 404", async () => {
  const f = await fixture();
  try {
    assertEquals((await f.app.request(f.path, { headers: f.headers })).status, 404);
    const upload = await f.upload(new File([png], "a.png", { type: "image/png" }));
    const task = await upload.json();
    await Deno.remove(join(f.directory, task.attachment));
    const response = await f.app.request(f.path, { headers: f.headers });
    assertEquals(response.status, 404);
    assertEquals(await response.json(), {
      error: "attachment not found",
      issues: [],
      requestId: response.headers.get("x-request-id"),
    });
  } finally {
    f.database.client.close();
  }
});

Deno.test("failed attachment database update cleans new files and keeps the previous attachment", async () => {
  const f = await fixture();
  try {
    const image = () => new File([png], "a.png", { type: "image/png" });
    const before = await (await f.upload(image())).json();
    await f.database.client.execute(
      `CREATE TRIGGER fail_attachment BEFORE UPDATE OF attachment ON tasks
      BEGIN SELECT RAISE(ABORT, 'forced attachment failure'); END`,
    );
    const response = await f.upload(image());
    assertEquals(response.status, 500);
    assertEquals(await f.files(), [before.attachment]);
    assertEquals(await f.database.db.select().from(tasks), [before]);
    const download = await f.app.request(f.path, { headers: f.headers });
    assertEquals(new Uint8Array(await download.arrayBuffer()), png);
  } finally {
    f.database.client.close();
  }
});

Deno.test("task replacement preserves attachment; soft delete hides it and restore recovers it", async () => {
  const f = await fixture();
  try {
    const saved = await (await f.upload(new File([png], "a.png", { type: "image/png" })))
      .json();
    const path = `/api/tasks/${f.task.id}`;
    const updated = await f.app.request(path, {
      method: "PUT",
      headers: { ...f.headers, "content-type": "application/json" },
      body: JSON.stringify({ title: "Updated title" }),
    });
    assertEquals((await updated.json()).attachment, saved.attachment);
    assertEquals(
      (await f.app.request(path, { method: "DELETE", headers: f.headers })).status,
      200,
    );
    assertEquals((await f.app.request(f.path, { headers: f.headers })).status, 404);
    assertEquals(
      (await f.upload(new File([png], "a.png", { type: "image/png" }))).status,
      404,
    );
    assertEquals(
      (await f.app.request(`${path}/restore`, { method: "POST", headers: f.headers }))
        .status,
      200,
    );
    const restored = await f.app.request(f.path, { headers: f.headers });
    assertEquals(restored.status, 200);
    assertEquals(new Uint8Array(await restored.arrayBuffer()), png);
  } finally {
    f.database.client.close();
  }
});

Deno.test("storage write failure does not change task metadata", async () => {
  const f = await fixture();
  try {
    await Deno.writeTextFile(f.directory, "not a directory");
    const response = await f.upload(new File([png], "a.png", { type: "image/png" }));
    assertEquals(response.status, 500);
    assertEquals(await f.database.db.select().from(tasks), [f.task]);
  } finally {
    f.database.client.close();
  }
});

Deno.test("unsafe stored attachment paths cannot access files outside the upload directory", async () => {
  const f = await fixture();
  try {
    await Deno.writeTextFile(join(f.root, "private.txt"), "private contents");
    await f.database.db.update(tasks).set({ attachment: "../private.txt" }).where(
      eq(tasks.id, f.task.id),
    );
    const response = await f.app.request(f.path, { headers: f.headers });
    assertEquals(response.status, 404);
    assert(!(await response.text()).includes("private contents"));
    assertEquals(
      await Deno.readTextFile(join(f.root, "private.txt")),
      "private contents",
    );
  } finally {
    f.database.client.close();
  }
});
