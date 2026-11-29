// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals } from "@std/assert";
import { createApp } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";

const file = await Deno.makeTempFile({ suffix: ".db" });
const database = createDb(`file:${file}`);
await migrate(database);
const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen() {} },
  createApp(database).fetch,
);
const base = `http://127.0.0.1:${server.addr.port}`;
const lines = ["Bonus 8: OpenAPI HTTP checks (temporary database)"];
const jsonHeaders = { "content-type": "application/json" };
const credentials = { email: "docs-proof@example.com", password: "DocsProof123!" };
try {
  const docs = await fetch(`${base}/docs`);
  assertEquals(docs.status, 200);
  const html = await docs.text();
  assert(html.includes("SwaggerUIBundle") && html.includes("/openapi.json"));
  lines.push(`GET /docs -> ${docs.status}; Swagger UI loads /openapi.json`);
  const document = await fetch(`${base}/openapi.json`);
  assertEquals(document.status, 200);
  const spec = await document.json();
  lines.push(`GET /openapi.json -> ${document.status}; OpenAPI ${spec.openapi}`);
  for (const [path, methods] of Object.entries(spec.paths)) {
    lines.push(`${Object.keys(methods as object).join(", ").toUpperCase()} ${path}`);
  }
  assertEquals(spec.components.securitySchemes.Bearer.scheme, "bearer");
  lines.push(`Bearer scheme: ${JSON.stringify(spec.components.securitySchemes.Bearer)}`);
  const registration = await fetch(`${base}/auth/register`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(credentials),
  });
  assertEquals(registration.status, 201);
  lines.push(
    `POST /auth/register -> ${registration.status}; ${await registration.text()}`,
  );
  const login = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(credentials),
  });
  assertEquals(login.status, 200);
  const { token } = await login.json();
  assert(typeof token === "string");
  lines.push(`POST /auth/login -> ${login.status}; JWT received (omitted from report)`);
  const headers = { ...jsonHeaders, authorization: `Bearer ${token}` };
  const created = await fetch(`${base}/api/tasks`, {
    method: "POST",
    headers,
    body: JSON.stringify({ title: "Review SQL notes" }),
  });
  assertEquals(created.status, 201);
  lines.push(`POST /api/tasks with Bearer -> ${created.status}; ${await created.text()}`);
  const invalid = await fetch(`${base}/api/tasks`, {
    method: "POST",
    headers,
    body: JSON.stringify({ title: "" }),
  });
  assertEquals(invalid.status, 400);
  lines.push(
    `POST /api/tasks with empty title -> ${invalid.status}; ${await invalid.text()}`,
  );
  const unauthenticated = await fetch(`${base}/api/tasks`);
  assertEquals(unauthenticated.status, 401);
  lines.push(
    `GET /api/tasks without Bearer -> ${unauthenticated.status}; ${await unauthenticated
      .text()}`,
  );
  const missing = await fetch(`${base}/api/tasks/9999`, { headers });
  assertEquals(missing.status, 404);
  lines.push(`GET /api/tasks/9999 -> ${missing.status}; ${await missing.text()}`);
  lines.push("HTTP endpoints verified; no screen control or browser rendering used.");
  const directory = new URL("../evidence/", import.meta.url);
  await Deno.mkdir(directory, { recursive: true });
  await Deno.writeTextFile(
    new URL("bonus8-openapi.json", directory),
    `${JSON.stringify(spec, null, 2)}\n`,
  );
  await Deno.writeTextFile(
    new URL("bonus8-docs.txt", directory),
    `${lines.join("\n")}\n`,
  );
  console.log(lines.join("\n"));
} finally {
  await server.shutdown();
  database.client.close();
}
