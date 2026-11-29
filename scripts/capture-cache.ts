// Mehmet Mert Seyhan, 2300007247
import { assertEquals } from "@std/assert";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { createApp } from "../src/app.ts";
import { signToken } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";
import { tasks, users } from "../src/schema.ts";
import { TaskCache } from "../src/task-cache.ts";
import { QueryRecorder } from "./compare-summary.ts";

const root = await Deno.makeTempDir();
const logger = new QueryRecorder();
const database = createDb(`file:${join(root, "proof.db")}`, logger);
await migrate(database);
const kv = await Deno.openKv(join(root, "cache.sqlite3"));
let clock = Date.now();
const cache = new TaskCache(kv, "proof-database", () => clock);
const [owner, other] = await database.db.insert(users).values([
  { email: "cache-proof@example.com", passwordHash: "unused-proof-hash" },
  { email: "other-cache@example.com", passwordHash: "unused-proof-hash" },
]).returning();
const [task] = await database.db.insert(tasks).values({
  userId: owner.id,
  title: "Original cache title",
}).returning();
const secret = "temporary-cache-proof-secret-32-bytes";
const token = await signToken(owner.id, secret);
const otherToken = await signToken(other.id, secret);
const app = createApp(
  database,
  secret,
  () => {},
  join(root, "uploads"),
  undefined,
  undefined,
  cache,
);
const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, app.fetch);
const base = `http://127.0.0.1:${server.addr.port}`;
const curl = Deno.build.os === "windows" ? "curl.exe" : "curl";
const path = `/api/tasks/${task.id}`;
const lines = [
  "Bonus 16: Deno KV cache (real curl, temporary SQLite and KV files)",
  'Key includes database and owner: ["task", "proof-database", 1, 1]',
  "Counts are task SELECT queries logged by Drizzle; KV operations and mutation queries are excluded.",
];

async function read(
  label: string,
  expectedStatus: number,
  expectedQueries: number,
  auth = token,
) {
  logger.clear();
  const result = await new Deno.Command(curl, {
    args: [
      "-sS",
      "-H",
      `Authorization: Bearer ${auth}`,
      "--write-out",
      "\n%{http_code}",
      `${base}${path}`,
    ],
    stdout: "piped",
    stderr: "piped",
  }).output();
  assertEquals(result.code, 0);
  const text = new TextDecoder().decode(result.stdout);
  const split = text.lastIndexOf("\n");
  assertEquals(Number(text.slice(split + 1)), expectedStatus);
  const count =
    logger.entries.filter((entry) => entry.query.toLowerCase().startsWith("select "))
      .length;
  assertEquals(count, expectedQueries);
  lines.push(
    "",
    `${label}: HTTP ${expectedStatus}; task SELECT queries: ${count}`,
    text.slice(0, split),
  );
  return JSON.parse(text.slice(0, split));
}
async function mutate(method: string, suffix = "", body?: unknown) {
  const response = await fetch(`${base}${path}${suffix}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assertEquals(response.status, 200);
  await response.text();
}
try {
  assertEquals((await read("First read / miss", 200, 1)).title, "Original cache title");
  assertEquals((await read("Second read / hit", 200, 0)).title, "Original cache title");
  await mutate("PUT", "", { title: "Updated cache title" });
  assertEquals((await read("Read after PUT", 200, 1)).title, "Updated cache title");
  await read("Repeated updated read / hit", 200, 0);
  await read("Another user cannot use the owner's cached row", 404, 1, otherToken);
  await database.db.update(tasks).set({ title: "Title after expiry" }).where(
    eq(tasks.id, task.id),
  );
  clock += 60_000;
  lines.push("", "Advanced controlled cache clock by 60,000 ms; no real-minute wait.");
  assertEquals((await read("Read at expiry", 200, 1)).title, "Title after expiry");
  await mutate("DELETE");
  await read("Read after DELETE", 404, 1);
  await mutate("POST", "/restore");
  assertEquals((await read("Read after restore", 200, 1)).title, "Title after expiry");
  const directory = new URL("../evidence/", import.meta.url);
  await Deno.mkdir(directory, { recursive: true });
  await Deno.writeTextFile(
    new URL("bonus16-cache.txt", directory),
    `${lines.join("\n")}\n`,
  );
  console.log(lines.join("\n"));
} finally {
  await server.shutdown();
  kv.close();
  database.client.close();
}
