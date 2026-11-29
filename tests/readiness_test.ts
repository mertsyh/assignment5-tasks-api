// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals } from "@std/assert";
import { QueryRecorder } from "../scripts/compare-summary.ts";
import { createApp } from "../src/app.ts";
import { createDb } from "../src/db.ts";

Deno.test("healthz is public and readiness executes SELECT 1 without needing migrations", async () => {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const recorder = new QueryRecorder();
  const database = createDb(`file:${file}`, recorder);
  const app = createApp(database, "readiness-test-secret", () => {});
  try {
    const healthy = await app.request("/healthz");
    assertEquals(healthy.status, 200);
    assertEquals(await healthy.json(), { ok: true });
    assertEquals(recorder.entries.length, 0);
    const ready = await app.request("/readyz");
    assertEquals(ready.status, 200);
    assertEquals(await ready.json(), { ready: true });
    assertEquals(ready.headers.get("cache-control"), "no-store");
    assert(ready.headers.get("x-request-id"));
    assertEquals(recorder.entries.length, 1);
    assertEquals(recorder.entries[0].query.toUpperCase(), "SELECT 1");
    await app.request("/readyz");
    assertEquals(recorder.entries.length, 2);
  } finally {
    database.client.close();
  }
});

Deno.test("database failure returns readiness 503 while healthz remains 200", async () => {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const database = createDb(`file:${file}`);
  const logs: string[] = [];
  const app = createApp(database, "readiness-test-secret", (line) => {
    logs.push(line);
  });
  database.client.close();
  const ready = await app.request("/readyz");
  assertEquals(ready.status, 503);
  assertEquals(await ready.json(), { ready: false });
  assertEquals(ready.headers.get("cache-control"), "no-store");
  assertEquals(JSON.parse(logs[0]).requestId, ready.headers.get("x-request-id"));
  assertEquals(JSON.parse(logs[0]).status, 503);
  for (const path of ["/healthz", "/health"]) {
    const response = await app.request(path);
    assertEquals(response.status, 200);
    assertEquals(await response.json(), { ok: true });
  }
});
