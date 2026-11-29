// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals, assertMatch } from "@std/assert";
import { createApp } from "../src/app.ts";
import { signToken } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";

const secret = "logging-test-secret-at-least-32-bytes";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const jsonHeaders = { "content-type": "application/json" };
const credentials = { email: "logging@example.com", password: "LogPassword123!" };

async function fixture() {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const database = createDb(`file:${file}`);
  await migrate(database);
  const lines: string[] = [];
  const app = createApp(database, secret, (line) => {
    lines.push(line);
  });
  return { database, app, lines };
}

Deno.test("every response has a unique request id and exactly one JSON request log", async () => {
  const { database, app, lines } = await fixture();
  try {
    const ids = new Set<string>();
    const token = await signToken(1, secret);
    const cases = [
      { path: "/health", status: 200 },
      { path: "/docs", status: 200 },
      { path: "/openapi.json", status: 200 },
      { path: "/api/tasks", status: 401 },
      {
        path: "/api/admin/users",
        status: 403,
        headers: { authorization: `Bearer ${token}` },
      },
      { path: "/missing", status: 404 },
      {
        path: "/auth/register",
        status: 201,
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify(credentials),
      },
      {
        path: "/auth/register",
        status: 409,
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify(credentials),
      },
      {
        path: "/auth/login",
        status: 400,
        method: "POST",
        headers: jsonHeaders,
        body: "{",
      },
    ];
    for (const [index, entry] of cases.entries()) {
      const response = await app.request(entry.path, {
        method: entry.method ?? "GET",
        headers: entry.headers,
        body: entry.body,
      });
      assertEquals(response.status, entry.status);
      const id = response.headers.get("x-request-id");
      assert(id);
      assertMatch(id, uuid);
      assert(!ids.has(id));
      ids.add(id);
      assertEquals(lines.length, index + 1);
      const log = JSON.parse(lines[index]);
      assertEquals(Object.keys(log).sort(), [
        "method",
        "ms",
        "path",
        "requestId",
        "status",
      ]);
      assertEquals(log.requestId, id);
      assertEquals(log.status, entry.status);
      assertEquals(log.method, entry.method ?? "GET");
      assert(Number.isFinite(log.ms) && log.ms >= 0);
    }
    const spec = await (await app.request("/openapi.json")).json();
    assertEquals(
      spec.paths["/health"].get.responses[200].headers["x-request-id"].schema.format,
      "uuid",
    );
    assertEquals(
      spec.paths["/api/tasks/{id}"].get.responses[404].content["application/json"].schema
        .$ref,
      "#/components/schemas/TracedErrorResponse",
    );
  } finally {
    database.client.close();
  }
});

Deno.test("all task 404 bodies correlate with the response header and log", async () => {
  const { database, app, lines } = await fixture();
  try {
    const token = await signToken(1, secret);
    for (
      const [method, path] of [
        ["GET", "/api/tasks/999"],
        ["PUT", "/api/tasks/999"],
        ["DELETE", "/api/tasks/999"],
        ["POST", "/api/tasks/999/restore"],
        ["GET", "/unknown"],
      ]
    ) {
      const response = await app.request(path, {
        method,
        headers: { ...jsonHeaders, authorization: `Bearer ${token}` },
        body: method === "PUT" ? JSON.stringify({ title: "Missing task" }) : undefined,
      });
      assertEquals(response.status, 404);
      const body = await response.json();
      const id = response.headers.get("x-request-id");
      assertEquals(body.requestId, id);
      assertEquals(JSON.parse(lines.at(-1)!).requestId, id);
      assertEquals(body.issues, []);
    }
  } finally {
    database.client.close();
  }
});

Deno.test("thrown errors produce one sanitized 500 log and a matching request id", async () => {
  const { database, app, lines } = await fixture();
  try {
    const sensitiveError =
      "password=secret-example; token=private-example; SQL parameters";
    app.get("/__test__/failure", () => {
      throw new Error(sensitiveError);
    });
    const response = await app.request("/__test__/failure");
    assertEquals(response.status, 500);
    assertEquals(lines.length, 1);
    const log = JSON.parse(lines[0]);
    assertEquals(log.status, 500);
    assertEquals(log.error, "internal_server_error");
    assertEquals(log.requestId, response.headers.get("x-request-id"));
    assertEquals(await response.json(), {
      error: "internal server error",
      issues: [],
      requestId: log.requestId,
    });
    assert(!lines[0].includes(sensitiveError));
    assert(!lines[0].includes("private-example"));
    assert(!lines[0].includes("secret-example"));
  } finally {
    database.client.close();
  }
});

Deno.test("logs omit passwords, hashes, tokens, cookies, queries and raw path values", async () => {
  const { database, app, lines } = await fixture();
  try {
    const register = await app.request("/auth/register", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify(credentials),
    });
    assertEquals(register.status, 201);
    const login = await app.request(`/auth/login?password=${credentials.password}`, {
      method: "POST",
      headers: { ...jsonHeaders, cookie: "private-cookie=secret-cookie" },
      body: JSON.stringify(credentials),
    });
    assertEquals(login.status, 200);
    const { token } = await login.json();
    const headers = {
      authorization: `Bearer ${token}`,
      "x-request-id": "untrusted-client-id",
    };
    const listed = await app.request(`/api/tasks?token=${token}`, { headers });
    assertEquals(listed.status, 200);
    assert(listed.headers.get("x-request-id") !== "untrusted-client-id");
    assertEquals((await app.request(`/api/tasks/${token}`, { headers })).status, 400);
    assertEquals(JSON.parse(lines.at(-1)!).path, "/api/tasks/:id");
    assertEquals((await app.request(`/unknown/${token}`, { headers })).status, 404);
    assertEquals(JSON.parse(lines.at(-1)!).path, "/<unmatched>");
    const hash =
      (await database.client.execute("SELECT password_hash FROM users")).rows[0]
        .password_hash;
    const text = lines.join("\n");
    for (
      const value of [
        credentials.password,
        credentials.email,
        token,
        String(hash),
        "secret-cookie",
        "untrusted-client-id",
        secret,
      ]
    ) {
      assert(!text.includes(value), "sensitive value was logged");
    }
  } finally {
    database.client.close();
  }
});

Deno.test("concurrent requests keep their own request id and log", async () => {
  const { database, app, lines } = await fixture();
  try {
    const responses = await Promise.all(
      Array.from({ length: 20 }, () => app.request("/health")),
    );
    assertEquals(lines.length, 20);
    const ids = responses.map((response) => response.headers.get("x-request-id"));
    assertEquals(new Set(ids).size, 20);
    const logIds = lines.map((line) => JSON.parse(line).requestId);
    assertEquals([...ids].sort(), logIds.sort());
  } finally {
    database.client.close();
  }
});
