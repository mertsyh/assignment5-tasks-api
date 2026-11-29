// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals } from "@std/assert";
import { join } from "node:path";
import { createApp } from "../src/app.ts";
import { signToken } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";
import { users } from "../src/schema.ts";
import { type TaskEvent, TaskSocketHub } from "../src/websocket.ts";
import { TaskSocketClient, withTimeout } from "./websocket-client.ts";

const root = await Deno.makeTempDir();
const database = createDb(`file:${join(root, "proof.db")}`);
await migrate(database);
const [owner, other] = await database.db.insert(users).values([
  { email: "ws-proof@example.com", passwordHash: "unused-proof-hash" },
  { email: "ws-other@example.com", passwordHash: "unused-proof-hash" },
]).returning();
const secret = "temporary-websocket-proof-secret-32-bytes";
const token = await signToken(owner.id, secret);
const otherToken = await signToken(other.id, secret);
const hub = new TaskSocketHub();
const logs: string[] = [];
const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen() {} },
  createApp(
    database,
    secret,
    (line) => {
      logs.push(line);
    },
    join(root, "uploads"),
    hub,
  ).fetch,
);
const base = `http://127.0.0.1:${server.addr.port}`;
const wsBase = base.replace("http:", "ws:");
const clients: TaskSocketClient[] = [];
const lines = [
  "Bonus 13: live updates (real HTTP and WebSocket clients, temporary database)",
  "Client A and B belong to user 1; client C belongs to user 2. Initial task lists are empty.",
];
const activeLists = [
  new Map<number, TaskEvent["task"]>(),
  new Map<number, TaskEvent["task"]>(),
];

async function request(path: string, method: string, body?: unknown, auth = token) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${auth}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert([200, 201].includes(response.status));
  return await response.json();
}
async function observe(type: TaskEvent["type"]) {
  for (let index = 0; index < 2; index++) {
    const event = await clients[index].next();
    assertEquals(event.type, type);
    assertEquals(event.task.userId, owner.id);
    if (event.task.deletedAt === null) activeLists[index].set(event.task.id, event.task);
    else activeLists[index].delete(event.task.id);
    lines.push(`Client ${index === 0 ? "A" : "B"}: ${JSON.stringify(event)}`);
    lines.push(`Active task ids: ${JSON.stringify([...activeLists[index].keys()])}`);
  }
}

try {
  const denied = await fetch(`${base}/ws?token=invalid-proof-token`);
  assertEquals(denied.status, 401);
  await denied.text();
  lines.push("GET /ws with an invalid token: HTTP 401");
  for (const auth of [token, token, otherToken]) {
    const client = new TaskSocketClient(`${wsBase}/ws?token=${encodeURIComponent(auth)}`);
    clients.push(client);
    await withTimeout(client.opened);
  }
  lines.push("All three WebSocket clients connected.");
  const created = await request("/api/tasks", "POST", { title: "Live proof" });
  await observe("created");
  await request(`/api/tasks/${created.id}`, "PUT", {
    title: "Live proof updated",
    status: "done",
  });
  await observe("updated");
  await request(`/api/tasks/${created.id}`, "DELETE");
  await observe("deleted");
  await request(`/api/tasks/${created.id}/restore`, "POST");
  await observe("restored");
  const otherTask = await request("/api/tasks", "POST", {
    title: "Other user's live proof",
  }, otherToken);
  assertEquals(await clients[2].next(), { type: "created", task: otherTask });
  assertEquals(clients[2].messages.length, 1);
  assertEquals(clients[0].messages.length, 4);
  assertEquals(clients[1].messages.length, 4);
  lines.push("Client C received only its own new task; no user-1 events were received.");
  lines.push("Client A: 4 events; client B: 4 events; client C: 1 own event.");
  await Promise.all(clients.map((client) => client.close()));
  assertEquals(hub.connectionCount(owner.id), 0);
  assertEquals(hub.connectionCount(other.id), 0);
  lines.push("After disconnect: 0 owner connections, 0 other-user connections.");
  assert(logs.every((line) => !line.includes(token) && !line.includes(otherToken)));
  lines.push("Handshake logs contain /ws and status 101, with no JWT or query string:");
  lines.push(...logs.filter((line) => JSON.parse(line).path === "/ws"));
  const directory = new URL("../evidence/", import.meta.url);
  await Deno.mkdir(directory, { recursive: true });
  await Deno.writeTextFile(
    new URL("bonus13-websocket.txt", directory),
    `${lines.join("\n")}\n`,
  );
  console.log(lines.join("\n"));
} finally {
  await Promise.all(clients.map((client) => client.close()));
  hub.closeAll();
  await server.shutdown();
  database.client.close();
}
