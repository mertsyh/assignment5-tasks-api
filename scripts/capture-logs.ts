// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals } from "@std/assert";
import { createApp } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";

const file = await Deno.makeTempFile({ suffix: ".db" });
const database = createDb(`file:${file}`);
await migrate(database);
const logs: string[] = [];
const secret = "temporary-log-proof-signing-key-32-bytes";
const app = createApp(database, secret, (line) => {
  logs.push(line);
});
const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, app.fetch);
const base = `http://127.0.0.1:${server.addr.port}`;
const lines = ["Bonus 10: request logging (real HTTP, temporary database)"];
const credentials = { email: "log-proof@example.com", password: "LogProof123!" };
const jsonHeaders = { "content-type": "application/json" };

async function request(path: string, expected: number, init?: RequestInit) {
  const response = await fetch(`${base}${path}`, init);
  assertEquals(response.status, expected);
  const body = await response.json();
  const id = response.headers.get("x-request-id");
  const log = JSON.parse(logs.at(-1)!);
  assert(id);
  assertEquals(log.requestId, id);
  assertEquals(log.status, expected);
  if ([404, 500].includes(expected)) assertEquals(body.requestId, id);
  lines.push(`${init?.method ?? "GET"} ${path}: HTTP ${expected}; x-request-id: ${id}`);
  if ([404, 500].includes(expected)) lines.push(JSON.stringify(body));
  return body;
}

try {
  await request("/health", 200);
  await request("/auth/register", 201, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(credentials),
  });
  const { token } = await request("/auth/login", 200, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(credentials),
  });
  const headers = { ...jsonHeaders, authorization: `Bearer ${token}` };
  await request("/api/tasks", 200, { headers });
  await request("/api/tasks/9999", 404, { headers });
  await request("/unknown", 404);
  await request("/api/tasks", 401);
  await request("/api/admin/users", 403, { headers });
  await request("/api/tasks", 400, {
    method: "POST",
    headers,
    body: JSON.stringify({ title: "" }),
  });
  await database.client.execute(`
    CREATE TRIGGER fail_log_proof BEFORE INSERT ON tasks
    BEGIN SELECT RAISE(ABORT, 'forced logging proof failure'); END
  `);
  await request("/auth/register", 500, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ ...credentials, email: "rollback-log@example.com" }),
  });
  assertEquals(logs.length, 10);
  assertEquals((await database.client.execute("SELECT id FROM users")).rows.length, 1);
  const hash = (await database.client.execute("SELECT password_hash FROM users")).rows[0]
    .password_hash;
  const text = logs.join("\n");
  for (
    const sensitive of [
      credentials.email,
      credentials.password,
      String(hash),
      token,
      secret,
      "forced logging proof failure",
    ]
  ) {
    assert(!text.includes(sensitive), "sensitive value was logged");
  }
  lines.push(
    "Verified one JSON log per request; header/body/log ids match for 404 and 500.",
  );
  lines.push(
    "Password, hash, JWT, signing secret, email and raw database error absent from logs.",
  );
  const directory = new URL("../evidence/", import.meta.url);
  await Deno.mkdir(directory, { recursive: true });
  await Deno.writeTextFile(new URL("bonus10-logs.jsonl", directory), `${text}\n`);
  await Deno.writeTextFile(
    new URL("bonus10-requests.txt", directory),
    `${lines.join("\n")}\n`,
  );
  console.log(`${lines.join("\n")}\n\n${text}`);
} finally {
  await server.shutdown();
  database.client.close();
}
