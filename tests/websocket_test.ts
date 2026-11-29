// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals } from "@std/assert";
import { SignJWT } from "jose";
import { TaskSocketClient, withTimeout } from "../scripts/websocket-client.ts";
import { createApp } from "../src/app.ts";
import { signToken } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";
import { users } from "../src/schema.ts";
import { TaskSocketHub } from "../src/websocket.ts";

const secret = "websocket-test-secret-at-least-32-bytes";
async function fixture() {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const uploads = await Deno.makeTempDir();
  const database = createDb(`file:${file}`);
  await migrate(database);
  const [owner, other] = await database.db.insert(users).values([
    { email: "ws-owner@example.com", passwordHash: "unused-test-hash" },
    { email: "ws-other@example.com", passwordHash: "unused-test-hash" },
  ]).returning();
  const hub = new TaskSocketHub();
  const logs: string[] = [];
  const app = createApp(
    database,
    secret,
    (line) => {
      logs.push(line);
    },
    uploads,
    hub,
  );
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, app.fetch);
  const base = `http://127.0.0.1:${server.addr.port}`;
  const wsBase = base.replace("http:", "ws:");
  const token = await signToken(owner.id, secret);
  const otherToken = await signToken(other.id, secret);
  const clients: TaskSocketClient[] = [];
  const connect = async (auth = token) => {
    const client = new TaskSocketClient(`${wsBase}/ws?token=${encodeURIComponent(auth)}`);
    clients.push(client);
    await withTimeout(client.opened);
    return client;
  };
  const request = async (path: string, method = "GET", body?: unknown, auth = token) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${auth}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const close = async () => {
    await Promise.all(clients.map((client) => client.close()));
    hub.closeAll();
    await server.shutdown();
    database.client.close();
  };
  return {
    app,
    database,
    base,
    owner,
    other,
    token,
    otherToken,
    hub,
    logs,
    connect,
    request,
    close,
  };
}

Deno.test("WebSocket rejects missing, bad, expired or wrong-secret JWTs before upgrade", async () => {
  const f = await fixture();
  try {
    const expired = await new SignJWT({ role: "user" }).setProtectedHeader({
      alg: "HS256",
    })
      .setSubject(String(f.owner.id)).setIssuedAt().setExpirationTime("-1s")
      .sign(new TextEncoder().encode(secret));
    for (
      const token of [
        undefined,
        "bad-token",
        expired,
        await signToken(f.owner.id, "wrong-secret"),
      ]
    ) {
      const response = await fetch(
        `${f.base}/ws${token ? `?token=${encodeURIComponent(token)}` : ""}`,
      );
      assertEquals(response.status, 401);
      assertEquals(await response.json(), { error: "unauthorized", issues: [] });
    }
    const ordinary = await fetch(`${f.base}/ws?token=${encodeURIComponent(f.token)}`);
    assertEquals(ordinary.status, 400);
    await ordinary.text();
    assertEquals(f.hub.connectionCount(f.owner.id), 0);
    assert(f.logs.every((line) => !line.includes(f.token) && !line.includes(expired)));
  } finally {
    await f.close();
  }
});

Deno.test("two sockets for the owner receive committed create/update/delete/restore events only", async () => {
  const f = await fixture();
  try {
    const first = await f.connect();
    const second = await f.connect();
    const other = await f.connect(f.otherToken);
    assertEquals(f.hub.connectionCount(f.owner.id), 2);
    const created = await f.request("/api/tasks", "POST", { title: "Live task" });
    assertEquals(created.status, 201);
    for (const client of [first, second]) {
      assertEquals(await client.next(), { type: "created", task: created.body });
    }
    const id = created.body.id;
    const updated = await f.request(`/api/tasks/${id}`, "PUT", {
      title: "Live updated",
      status: "done",
    });
    for (const client of [first, second]) {
      assertEquals(await client.next(), { type: "updated", task: updated.body });
    }
    assertEquals((await f.request(`/api/tasks/${id}`, "DELETE")).status, 200);
    for (const client of [first, second]) {
      const event = await client.next();
      assertEquals(event.type, "deleted");
      assertEquals(event.task.id, id);
      assert(event.task.deletedAt !== null);
    }
    const restored = await f.request(`/api/tasks/${id}/restore`, "POST");
    for (const client of [first, second]) {
      assertEquals(await client.next(), { type: "restored", task: restored.body });
    }
    // A subsequent event on the other user's stream is a barrier for prior messages.
    const otherTask = await f.request("/api/tasks", "POST", {
      title: "Other user's task",
    }, f.otherToken);
    assertEquals(await other.next(), { type: "created", task: otherTask.body });
    assertEquals(other.messages.length, 1);
    assertEquals(first.messages.length, 4);
    assertEquals(second.messages.length, 4);
    assert(f.logs.some((line) => JSON.parse(line).status === 101));
    assert(
      f.logs.every((line) => !line.includes(f.token) && !line.includes(f.otherToken)),
    );
  } finally {
    await f.close();
  }
});

Deno.test("failed task writes and ownership violations produce no WebSocket events", async () => {
  const f = await fixture();
  try {
    const client = await f.connect();
    assertEquals((await f.request("/api/tasks", "POST", { title: "" })).status, 400);
    assertEquals(
      (await f.request("/api/tasks/999", "PUT", { title: "Missing" })).status,
      404,
    );
    await f.database.client.execute(`CREATE TRIGGER fail_ws BEFORE INSERT ON tasks
      BEGIN SELECT RAISE(ABORT, 'forced websocket write failure'); END`);
    assertEquals(
      (await f.request("/api/tasks", "POST", { title: "Must fail" })).status,
      500,
    );
    await f.database.client.execute("DROP TRIGGER fail_ws");
    const created = await f.request("/api/tasks", "POST", { title: "Committed" });
    assertEquals(await client.next(), { type: "created", task: created.body });
    assertEquals(
      (await f.request(
        `/api/tasks/${created.body.id}`,
        "DELETE",
        undefined,
        f.otherToken,
      )).status,
      404,
    );
    const updated = await f.request(`/api/tasks/${created.body.id}`, "PUT", {
      title: "Barrier",
    });
    assertEquals(await client.next(), { type: "updated", task: updated.body });
    assertEquals(client.messages.length, 2);
  } finally {
    await f.close();
  }
});

Deno.test("WebSocket close removes the connection and reconnect works", async () => {
  const f = await fixture();
  try {
    const client = await f.connect();
    assertEquals(f.hub.connectionCount(f.owner.id), 1);
    await client.close();
    assertEquals(f.hub.connectionCount(f.owner.id), 0);
    const replacement = await f.connect();
    const created = await f.request("/api/tasks", "POST", { title: "After reconnect" });
    assertEquals(await replacement.next(), { type: "created", task: created.body });
    assertEquals(client.messages.length, 0);
  } finally {
    await f.close();
  }
});

Deno.test("WebSocket connection closes when its JWT expires", async () => {
  const f = await fixture();
  try {
    const shortToken = await new SignJWT({ role: "user" }).setProtectedHeader({
      alg: "HS256",
    })
      .setSubject(String(f.owner.id)).setIssuedAt().setExpirationTime(
        Math.floor(Date.now() / 1000) + 2,
      )
      .sign(new TextEncoder().encode(secret));
    const client = await f.connect(shortToken);
    const closed = await withTimeout(client.closed, 4000);
    assertEquals(closed.code, 1008);
    assertEquals(closed.reason, "Token expired");
    assertEquals(f.hub.connectionCount(f.owner.id), 0);
  } finally {
    await f.close();
  }
});

Deno.test("attachment changes send owner-only updates and failed uploads send no event", async () => {
  const f = await fixture();
  try {
    const owner = await f.connect();
    const other = await f.connect(f.otherToken);
    const created = await f.request("/api/tasks", "POST", { title: "Attachment task" });
    await owner.next();
    const path = `/api/tasks/${created.body.id}/attachment`;
    const upload = async (type: string) => {
      const body = new FormData();
      body.set("file", new File([new Uint8Array([137, 80, 78, 71])], "a.png", { type }));
      const response = await fetch(`${f.base}${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${f.token}` },
        body,
      });
      return { status: response.status, body: await response.json() };
    };
    const saved = await upload("image/png");
    assertEquals(saved.status, 200);
    assertEquals(await owner.next(), { type: "updated", task: saved.body });
    assertEquals((await upload("text/plain")).status, 415);
    const barrier = await f.request(`/api/tasks/${created.body.id}`, "PUT", {
      title: "Barrier",
    });
    assertEquals(await owner.next(), { type: "updated", task: barrier.body });
    const otherTask = await f.request(
      "/api/tasks",
      "POST",
      { title: "Other barrier" },
      f.otherToken,
    );
    assertEquals(await other.next(), { type: "created", task: otherTask.body });
    assertEquals(owner.messages.length, 3);
    assertEquals(other.messages.length, 1);
  } finally {
    await f.close();
  }
});
