// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals } from "@std/assert";
import { freshDatabaseApp } from "./helpers.ts";

Deno.test("OpenAPI lists all operations with Bearer protection and applicable errors", async () => {
  const { app, database } = await freshDatabaseApp();
  try {
    const response = await app.request("/openapi.json");
    assertEquals(response.status, 200);
    const spec = await response.json();
    assertEquals(spec.openapi, "3.0.0");
    assertEquals(spec.components.securitySchemes.Bearer, {
      type: "http",
      scheme: "bearer",
      bearerFormat: "JWT",
    });
    const expected: Record<string, string[]> = {
      "/health": ["get"],
      "/healthz": ["get"],
      "/readyz": ["get"],
      "/ws": ["get"],
      "/auth/register": ["post"],
      "/auth/login": ["post"],
      "/api/me/summary": ["get"],
      "/api/admin/users": ["get"],
      "/api/tasks": ["get", "post"],
      "/api/tasks/{id}": ["get", "put", "delete"],
      "/api/tasks/{id}/restore": ["post"],
      "/api/tasks/{id}/attachment": ["post", "get"],
      "/docs": ["get"],
      "/openapi.json": ["get"],
    };
    assertEquals(Object.keys(spec.paths).sort(), Object.keys(expected).sort());
    for (const [path, methods] of Object.entries(expected)) {
      assertEquals(Object.keys(spec.paths[path]).sort(), [...methods].sort());
      for (const method of methods) {
        const operation = spec.paths[path][method];
        if (path.startsWith("/api/")) {
          assertEquals(operation.security, [{ Bearer: [] }]);
          assert(operation.responses[401]);
          assert(operation.responses[500]);
        }
        if (path.startsWith("/api/tasks")) assert(operation.responses[400]);
        if (path.includes("{id}")) assert(operation.responses[404]);
      }
    }
    assert(spec.paths["/auth/register"].post.responses[409]);
    assert(spec.paths["/auth/login"].post.responses[401]);
    assert(spec.paths["/auth/login"].post.responses[429].headers["Retry-After"]);
    assert(spec.paths["/api/admin/users"].get.responses[403]);
    assert(spec.paths["/readyz"].get.responses[503]);
    assert(spec.paths["/ws"].get.responses[101]);
    assertEquals(spec.paths["/ws"].get.security, [{ WebSocketToken: [] }]);
    assert(spec.paths["/api/tasks/{id}/attachment"].post.responses[413]);
    assert(spec.paths["/api/tasks/{id}/attachment"].post.responses[415]);
    assertEquals(spec.components.schemas.Credentials.properties.password.minLength, 8);
    assertEquals(spec.components.schemas.TaskInput.properties.title.maxLength, 100);
    assertEquals(spec.components.schemas.TaskInput.properties.status.default, "todo");
    assertEquals(spec.components.schemas.TaskInput.required, ["title"]);
    const params = spec.paths["/api/tasks"].get.parameters;
    assertEquals(
      params.find((param: { name: string }) => param.name === "limit").schema.maximum,
      100,
    );
  } finally {
    database.client.close();
  }
});

Deno.test("docs serves Swagger UI configured to load the local OpenAPI document", async () => {
  const { app, database } = await freshDatabaseApp();
  try {
    const response = await app.request("/docs");
    assertEquals(response.status, 200);
    assert(response.headers.get("content-type")?.includes("text/html"));
    const html = await response.text();
    assert(html.includes("SwaggerUIBundle"));
    assert(html.includes("/openapi.json"));
    assert(!html.includes("dev-secret"));
  } finally {
    database.client.close();
  }
});

Deno.test("documented JSON validation and defaults match live handlers", async () => {
  const { app, database } = await freshDatabaseApp();
  const jsonHeaders = { "content-type": "application/json" };
  const credentials = { email: "docs@example.com", password: "docs-password-123" };
  try {
    assertEquals(
      (await app.request("/auth/register", {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify(credentials),
      })).status,
      201,
    );
    const login = await app.request("/auth/login", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify(credentials),
    });
    assertEquals(login.status, 200);
    const { token } = await login.json();
    const headers = { ...jsonHeaders, authorization: `Bearer ${token}` };
    const invalid = await app.request("/api/tasks", {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "x".repeat(101) }),
    });
    assertEquals(invalid.status, 400);
    const error = await invalid.json();
    assertEquals(error.error, "validation failed");
    assertEquals(error.issues[0].path, ["title"]);
    const created = await app.request("/api/tasks", {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "  Docs example  " }),
    });
    assertEquals(created.status, 201);
    const task = await created.json();
    assertEquals(task.title, "Docs example");
    assertEquals(task.status, "todo");
    assertEquals(task.priority, "medium");
    assertEquals(task.courseCode, null);
    assertEquals(task.dueDate, null);
    const missing = await app.request("/api/tasks", {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    assertEquals(missing.status, 400);
    const noAuth = await app.request("/api/tasks", {
      method: "POST",
      headers: jsonHeaders,
      body: "{",
    });
    assertEquals(noAuth.status, 401);
    for (const contentType of ["text/plain", "application/json"]) {
      const badBody = await app.request("/auth/login", {
        method: "POST",
        headers: { "content-type": contentType },
        body: "{",
      });
      assertEquals(badBody.status, 400);
      const body = await badBody.json();
      assertEquals(body.error, "validation failed");
      assert(Array.isArray(body.issues));
    }
  } finally {
    database.client.close();
  }
});
