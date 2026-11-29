//Mehmet Mert Seyhan
//2300007247
import { assert, assertEquals, assertObjectMatch } from "@std/assert";
import { freshApp } from "./helpers.ts";

async function authenticatedApp(
  email = "owner@example.com",
  existingApp?: Awaited<ReturnType<typeof freshApp>>,
) {
  const app = existingApp ?? await freshApp();

  const credentials = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email,
      password: "test-password-123",
    }),
  };

  const registration = await app.request("/auth/register", credentials);
  assertEquals(registration.status, 201);

  const login = await app.request("/auth/login", credentials);
  assertEquals(login.status, 200);

  const body: unknown = await login.json();
  assert(body !== null && typeof body === "object");
  assert("token" in body);
  assert(typeof body.token === "string");

  // Archive the registration welcome task so each CRUD test defines its active data.
  const headers = { authorization: `Bearer ${body.token}` };
  const listed = await app.request("/api/tasks", { headers });
  assertEquals(listed.status, 200);
  const page: unknown = await listed.json();
  assert(page !== null && typeof page === "object");
  assert("items" in page && Array.isArray(page.items));
  assertEquals(page.items.length, 1);
  const [welcome] = page.items;
  assert(welcome !== null && typeof welcome === "object");
  assert("id" in welcome && typeof welcome.id === "number");
  assertObjectMatch(welcome, { title: "Welcome! Add your first study task" });
  const archived = await app.request(`/api/tasks/${welcome.id}`, {
    method: "DELETE",
    headers,
  });
  assertEquals(archived.status, 200);

  return { app, token: body.token };
}
async function createTask(
  app: Awaited<ReturnType<typeof freshApp>>,
  token: string,
  title = "Original task",
) {
  const response = await app.request("/api/tasks", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ title }),
  });

  assertEquals(response.status, 201);

  const body: unknown = await response.json();

  assert(body !== null && typeof body === "object");
  assert("id" in body && typeof body.id === "number");

  return body.id;
}
Deno.test("creating a task requires a token", async () => {
  const app = await freshApp();

  const response = await app.request("/api/tasks", {
    method: "POST",
  });

  assertEquals(response.status, 401);
  assertEquals(await response.json(), {
    error: "unauthorized",
    issues: [],
  });
});

Deno.test("creating a task rejects an unknown token", async () => {
  const app = await freshApp();

  const response = await app.request("/api/tasks", {
    method: "POST",
    headers: { authorization: "Bearer invalid-token" },
  });

  assertEquals(response.status, 401);
  assertEquals(await response.json(), {
    error: "unauthorized",
    issues: [],
  });
});

Deno.test("creating a task sets the owner and default values", async () => {
  const { app, token } = await authenticatedApp();

  const response = await app.request("/api/tasks", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      title: "Review database notes",
    }),
  });

  assertEquals(response.status, 201);
  const created: unknown = await response.json();
  assert(created !== null && typeof created === "object");
  assert("id" in created && typeof created.id === "number" && created.id > 0);
  assertObjectMatch(created, {
    userId: 1,
    title: "Review database notes",
    status: "todo",
    priority: "medium",
  });
});

Deno.test("creating a task rejects an invalid status", async () => {
  const { app, token } = await authenticatedApp();

  const response = await app.request("/api/tasks", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      title: "Review database notes",
      status: "finished",
    }),
  });

  assertEquals(response.status, 400);
  assertObjectMatch(await response.json(), {
    error: "validation failed",
  });
});

Deno.test("listing tasks returns an empty page with default values", async () => {
  const { app, token } = await authenticatedApp();

  const response = await app.request("/api/tasks", {
    headers: { authorization: `Bearer ${token}` },
  });

  assertEquals(response.status, 200);
  assertEquals(await response.json(), {
    items: [],
    page: 1,
    limit: 20,
    total: 0,
  });
});

Deno.test("listing tasks returns the correct items on page two", async () => {
  const { app, token } = await authenticatedApp();

  const ids: number[] = [];
  for (let number = 1; number <= 5; number++) {
    ids.push(await createTask(app, token, `Task ${number}`));
  }

  const response = await app.request("/api/tasks?page=2&limit=2", {
    headers: { authorization: `Bearer ${token}` },
  });

  assertEquals(response.status, 200);

  const body: unknown = await response.json();

  assert(body !== null && typeof body === "object");
  assert("items" in body && Array.isArray(body.items));

  assertObjectMatch(body, {
    page: 2,
    limit: 2,
    total: 5,
  });

  assertEquals(body.items.length, 2);
  assertObjectMatch(body.items[0], { id: ids[2], title: "Task 3" });
  assertObjectMatch(body.items[1], { id: ids[3], title: "Task 4" });
});

Deno.test("listing tasks filters items and total by status", async () => {
  const { app, token } = await authenticatedApp();

  const completedIds: number[] = [];
  for (const status of ["todo", "done", "in-progress", "done"]) {
    const created = await app.request("/api/tasks", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        title: `Task with status ${status}`,
        status,
      }),
    });

    assertEquals(created.status, 201);
    const task: unknown = await created.json();
    assert(task !== null && typeof task === "object");
    assert("id" in task && typeof task.id === "number");
    if (status === "done") completedIds.push(task.id);
  }

  const response = await app.request("/api/tasks?status=done", {
    headers: { authorization: `Bearer ${token}` },
  });

  assertEquals(response.status, 200);

  const body: unknown = await response.json();

  assert(body !== null && typeof body === "object");
  assert("items" in body && Array.isArray(body.items));

  assertObjectMatch(body, {
    page: 1,
    limit: 20,
    total: 2,
  });

  assertEquals(body.items.length, 2);
  assertObjectMatch(body.items[0], { id: completedIds[0], status: "done" });
  assertObjectMatch(body.items[1], { id: completedIds[1], status: "done" });
});

Deno.test("each user lists only their own tasks", async () => {
  const { app, token: firstToken } = await authenticatedApp();
  const { token: secondToken } = await authenticatedApp("second@example.com", app);

  const accounts = [
    { token: firstToken, title: "First user's task", userId: 1 },
    { token: secondToken, title: "Second user's task", userId: 2 },
  ];

  for (const account of accounts) {
    const created = await app.request("/api/tasks", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${account.token}`,
      },
      body: JSON.stringify({ title: account.title }),
    });

    assertEquals(created.status, 201);
  }

  for (const account of accounts) {
    const response = await app.request("/api/tasks", {
      headers: {
        authorization: `Bearer ${account.token}`,
      },
    });

    assertEquals(response.status, 200);

    const body: unknown = await response.json();

    assert(body !== null && typeof body === "object");
    assert("items" in body && Array.isArray(body.items));

    assertObjectMatch(body, {
      page: 1,
      limit: 20,
      total: 1,
    });

    assertEquals(body.items.length, 1);
    assertObjectMatch(body.items[0], {
      title: account.title,
      userId: account.userId,
    });
  }
});

Deno.test("a user can read their own task", async () => {
  const { app, token } = await authenticatedApp();
  const id = await createTask(app, token, "My private task");

  const response = await app.request(`/api/tasks/${id}`, {
    headers: { authorization: `Bearer ${token}` },
  });

  assertEquals(response.status, 200);
  assertObjectMatch(await response.json(), {
    id,
    userId: 1,
    title: "My private task",
    status: "todo",
    priority: "medium",
  });
});

Deno.test("reading a missing task returns 404", async () => {
  const { app, token } = await authenticatedApp();

  const response = await app.request("/api/tasks/999", {
    headers: { authorization: `Bearer ${token}` },
  });

  assertEquals(response.status, 404);
  assertEquals(await response.json(), {
    error: "task not found",
    issues: [],
    requestId: response.headers.get("x-request-id"),
  });
});

Deno.test("a user cannot read another user's task", async () => {
  const { app, token: ownerToken } = await authenticatedApp();
  const id = await createTask(app, ownerToken, "Owner's private task");

  const { token: otherToken } = await authenticatedApp(
    "other@example.com",
    app,
  );

  const response = await app.request(`/api/tasks/${id}`, {
    headers: { authorization: `Bearer ${otherToken}` },
  });

  assertEquals(response.status, 404);
  assertEquals(await response.json(), {
    error: "task not found",
    issues: [],
    requestId: response.headers.get("x-request-id"),
  });
});

Deno.test("updating a task saves the new values", async () => {
  const { app, token } = await authenticatedApp();
  const id = await createTask(app, token);

  const updatedValues = {
    title: "Updated task",
    status: "done",
    priority: "high",
  };

  const response = await app.request(`/api/tasks/${id}`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(updatedValues),
  });

  assertEquals(response.status, 200);
  assertObjectMatch(await response.json(), updatedValues);

  const saved = await app.request(`/api/tasks/${id}`, {
    headers: { authorization: `Bearer ${token}` },
  });

  assertEquals(saved.status, 200);
  assertObjectMatch(await saved.json(), updatedValues);
});

Deno.test("updating a missing task returns 404", async () => {
  const { app, token } = await authenticatedApp();

  const response = await app.request("/api/tasks/999", {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ title: "Updated task" }),
  });

  assertEquals(response.status, 404);
  assertEquals(await response.json(), {
    error: "task not found",
    issues: [],
    requestId: response.headers.get("x-request-id"),
  });
});

Deno.test("a user cannot update another user's task", async () => {
  const { app, token: ownerToken } = await authenticatedApp();
  const id = await createTask(app, ownerToken);

  const { token: otherToken } = await authenticatedApp(
    "other@example.com",
    app,
  );

  const response = await app.request(`/api/tasks/${id}`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${otherToken}`,
    },
    body: JSON.stringify({
      title: "Unauthorized change",
      status: "done",
      priority: "high",
    }),
  });

  assertEquals(response.status, 404);

  const original = await app.request(`/api/tasks/${id}`, {
    headers: { authorization: `Bearer ${ownerToken}` },
  });

  assertEquals(original.status, 200);
  assertObjectMatch(await original.json(), {
    title: "Original task",
    status: "todo",
    priority: "medium",
  });
});

Deno.test("updating a task rejects an empty title", async () => {
  const { app, token } = await authenticatedApp();
  const id = await createTask(app, token);

  const response = await app.request(`/api/tasks/${id}`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ title: "" }),
  });

  assertEquals(response.status, 400);
  assertObjectMatch(await response.json(), {
    error: "validation failed",
  });
});

Deno.test("deleting a task hides it from normal reads", async () => {
  const { app, token } = await authenticatedApp();
  const id = await createTask(app, token);

  const response = await app.request(`/api/tasks/${id}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}` },
  });

  assertEquals(response.status, 200);
  assertEquals(await response.json(), { ok: true });

  const readAfterDelete = await app.request(`/api/tasks/${id}`, {
    headers: { authorization: `Bearer ${token}` },
  });

  assertEquals(readAfterDelete.status, 404);
});

Deno.test("deleting a missing task returns 404", async () => {
  const { app, token } = await authenticatedApp();

  const response = await app.request("/api/tasks/999", {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}` },
  });

  assertEquals(response.status, 404);
  assertEquals(await response.json(), {
    error: "task not found",
    issues: [],
    requestId: response.headers.get("x-request-id"),
  });
});

Deno.test("a user cannot delete another user's task", async () => {
  const { app, token: ownerToken } = await authenticatedApp();
  const id = await createTask(app, ownerToken);

  const { token: otherToken } = await authenticatedApp(
    "other@example.com",
    app,
  );

  const response = await app.request(`/api/tasks/${id}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${otherToken}` },
  });

  assertEquals(response.status, 404);

  const original = await app.request(`/api/tasks/${id}`, {
    headers: { authorization: `Bearer ${ownerToken}` },
  });

  assertEquals(original.status, 200);
  assertObjectMatch(await original.json(), {
    id,
    title: "Original task",
    userId: 1,
  });
});
Deno.test("listing tasks rejects invalid query values", async () => {
  const { app, token } = await authenticatedApp();

  const queries = [
    "page=0",
    "page=-1",
    "page=abc",
    "page=1.5",
    "limit=0",
    "limit=101",
    "limit=abc",
    "status=finished",
  ];

  for (const query of queries) {
    const response = await app.request(`/api/tasks?${query}`, {
      headers: { authorization: `Bearer ${token}` },
    });

    assertEquals(response.status, 400, query);
    assertObjectMatch(await response.json(), {
      error: "validation failed",
    });
  }
});

Deno.test("task routes reject invalid task ids", async () => {
  const { app, token } = await authenticatedApp();

  for (const id of ["abc", "0", "-1", "1.5"]) {
    for (const method of ["GET", "PUT", "DELETE"]) {
      const response = await app.request(`/api/tasks/${id}`, {
        method,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: method === "PUT" ? JSON.stringify({ title: "Updated task" }) : undefined,
      });

      assertEquals(response.status, 400, `${method} with id ${id}`);
      assertObjectMatch(await response.json(), {
        error: "validation failed",
      });
    }
  }
});

Deno.test("body endpoints reject malformed JSON", async () => {
  const { app, token } = await authenticatedApp();
  const id = await createTask(app, token);

  const requests = [
    { path: "/auth/register", method: "POST" },
    { path: "/auth/login", method: "POST" },
    { path: "/api/tasks", method: "POST" },
    { path: `/api/tasks/${id}`, method: "PUT" },
  ];

  for (const request of requests) {
    const response = await app.request(request.path, {
      method: request.method,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: '{"title":',
    });

    assertEquals(response.status, 400, request.path);
    assertObjectMatch(await response.json(), {
      error: "validation failed",
    });
  }
});

Deno.test("an unknown route returns the common error shape", async () => {
  const app = await freshApp();

  const response = await app.request("/does-not-exist");

  assertEquals(response.status, 404);
  assertEquals(await response.json(), {
    error: "not found",
    issues: [],
    requestId: response.headers.get("x-request-id"),
  });
});

Deno.test("courseCode is saved and can be updated", async () => {
  const { app, token } = await authenticatedApp();

  const headers = {
    "content-type": "application/json",
    authorization: `Bearer ${token}`,
  };

  const created = await app.request("/api/tasks", {
    method: "POST",
    headers,
    body: JSON.stringify({
      title: "Finish the assignment",
      courseCode: "  SEN0415  ",
    }),
  });

  assertEquals(created.status, 201);

  const createdBody: unknown = await created.json();
  assert(createdBody !== null && typeof createdBody === "object");
  assert("id" in createdBody && typeof createdBody.id === "number");
  assertObjectMatch(createdBody, { courseCode: "SEN0415" });

  const path = `/api/tasks/${createdBody.id}`;
  const saved = await app.request(path, { headers });

  assertEquals(saved.status, 200);
  assertObjectMatch(await saved.json(), { courseCode: "SEN0415" });

  const updated = await app.request(path, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      title: "Finish the assignment",
      courseCode: "SEN0416",
    }),
  });

  assertEquals(updated.status, 200);
  assertObjectMatch(await updated.json(), { courseCode: "SEN0416" });

  const readAfterUpdate = await app.request(path, { headers });

  assertEquals(readAfterUpdate.status, 200);
  assertObjectMatch(await readAfterUpdate.json(), { courseCode: "SEN0416" });
});

Deno.test("courseCode defaults to null when omitted", async () => {
  const { app, token } = await authenticatedApp();
  const id = await createTask(app, token);

  const response = await app.request(`/api/tasks/${id}`, {
    headers: { authorization: `Bearer ${token}` },
  });

  assertEquals(response.status, 200);
  assertObjectMatch(await response.json(), { courseCode: null });
});

Deno.test("creating a task rejects invalid course codes", async () => {
  const { app, token } = await authenticatedApp();

  for (const courseCode of ["", "   ", "X".repeat(21), 42]) {
    const response = await app.request("/api/tasks", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        title: "Finish the assignment",
        courseCode,
      }),
    });

    assertEquals(response.status, 400, JSON.stringify(courseCode));
    assertObjectMatch(await response.json(), { error: "validation failed" });
  }

  const listed = await app.request("/api/tasks", {
    headers: { authorization: `Bearer ${token}` },
  });

  assertEquals(listed.status, 200);
  assertEquals(await listed.json(), {
    items: [],
    page: 1,
    limit: 20,
    total: 0,
  });
});

Deno.test("dueDate is saved and can be updated", async () => {
  const { app, token } = await authenticatedApp();
  const headers = {
    "content-type": "application/json",
    authorization: `Bearer ${token}`,
  };

  const created = await app.request("/api/tasks", {
    method: "POST",
    headers,
    body: JSON.stringify({ title: "Plan revision", dueDate: "2030-12-01" }),
  });
  assertEquals(created.status, 201);

  const body: unknown = await created.json();
  assert(body !== null && typeof body === "object");
  assert("id" in body && typeof body.id === "number");
  assertObjectMatch(body, { dueDate: "2030-12-01" });

  const path = `/api/tasks/${body.id}`;
  const saved = await app.request(path, { headers });
  assertEquals(saved.status, 200);
  assertObjectMatch(await saved.json(), { dueDate: "2030-12-01" });

  const updated = await app.request(path, {
    method: "PUT",
    headers,
    body: JSON.stringify({ title: "Plan revision", dueDate: "2030-12-15" }),
  });
  assertEquals(updated.status, 200);

  const readAfterUpdate = await app.request(path, { headers });
  assertEquals(readAfterUpdate.status, 200);
  assertObjectMatch(await readAfterUpdate.json(), { dueDate: "2030-12-15" });
});

Deno.test("dueDate defaults to null when omitted", async () => {
  const { app, token } = await authenticatedApp();
  const id = await createTask(app, token);

  const response = await app.request(`/api/tasks/${id}`, {
    headers: { authorization: `Bearer ${token}` },
  });

  assertEquals(response.status, 200);
  assertObjectMatch(await response.json(), { dueDate: null });
});

Deno.test("creating a task rejects invalid due dates", async () => {
  const { app, token } = await authenticatedApp();

  for (const dueDate of ["2030-02-30", "25/11/2030", "not-a-date", 123]) {
    const response = await app.request("/api/tasks", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ title: "Plan revision", dueDate }),
    });

    assertEquals(response.status, 400, JSON.stringify(dueDate));
    assertObjectMatch(await response.json(), { error: "validation failed" });
  }
});

Deno.test("the owner can restore a deleted task with all metadata intact", async () => {
  const { app, token } = await authenticatedApp();
  const id = await createTask(app, token);
  const path = `/api/tasks/${id}`;
  const headers = {
    "content-type": "application/json",
    authorization: `Bearer ${token}`,
  };

  const updated = await app.request(path, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      title: "Restore all metadata",
      status: "done",
      priority: "high",
      courseCode: "SEN0415",
      dueDate: "2030-12-01",
    }),
  });
  assertEquals(updated.status, 200);
  const original: unknown = await updated.json();

  assertEquals((await app.request(path, { method: "DELETE", headers })).status, 200);
  assertEquals((await app.request(path, { headers })).status, 404);

  const hidden = await app.request("/api/tasks?status=done", { headers });
  assertEquals(hidden.status, 200);
  assertEquals(await hidden.json(), { items: [], page: 1, limit: 20, total: 0 });

  const restored = await app.request(`${path}/restore`, { method: "POST", headers });
  assertEquals(restored.status, 200);
  assertEquals(await restored.json(), original);

  const read = await app.request(path, { headers });
  assertEquals(read.status, 200);
  assertEquals(await read.json(), original);

  const visible = await app.request("/api/tasks?status=done", { headers });
  assertEquals(visible.status, 200);
  assertEquals(await visible.json(), { items: [original], page: 1, limit: 20, total: 1 });
});

Deno.test("restore rejects active and missing tasks", async () => {
  const { app, token } = await authenticatedApp();
  const id = await createTask(app, token);
  const headers = { authorization: `Bearer ${token}` };

  for (const taskId of [id, 999]) {
    const response = await app.request(`/api/tasks/${taskId}/restore`, {
      method: "POST",
      headers,
    });
    assertEquals(response.status, 404);
    assertEquals(await response.json(), {
      error: "task not found",
      issues: [],
      requestId: response.headers.get("x-request-id"),
    });
  }

  assertEquals((await app.request(`/api/tasks/${id}`, { headers })).status, 200);
});

Deno.test("a user cannot restore another user's deleted task", async () => {
  const { app, token } = await authenticatedApp();
  const id = await createTask(app, token);
  const path = `/api/tasks/${id}`;
  const headers = { authorization: `Bearer ${token}` };
  assertEquals((await app.request(path, { method: "DELETE", headers })).status, 200);

  const { token: otherToken } = await authenticatedApp("other@example.com", app);
  const denied = await app.request(`${path}/restore`, {
    method: "POST",
    headers: { authorization: `Bearer ${otherToken}` },
  });
  assertEquals(denied.status, 404);
  assertEquals(await denied.json(), {
    error: "task not found",
    issues: [],
    requestId: denied.headers.get("x-request-id"),
  });
  assertEquals((await app.request(path, { headers })).status, 404);

  const restored = await app.request(`${path}/restore`, { method: "POST", headers });
  assertEquals(restored.status, 200);
});

Deno.test("restore requires a valid token", async () => {
  const app = await freshApp();
  const attempts: HeadersInit[] = [{}, { authorization: "Bearer invalid-token" }];

  for (const headers of attempts) {
    const response = await app.request("/api/tasks/1/restore", {
      method: "POST",
      headers,
    });
    assertEquals(response.status, 401);
    assertEquals(await response.json(), { error: "unauthorized", issues: [] });
  }
});

Deno.test("restore validates the task id", async () => {
  const { app, token } = await authenticatedApp();

  for (const id of ["abc", "0", "-1", "1.5"]) {
    const response = await app.request(`/api/tasks/${id}/restore`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    assertEquals(response.status, 400);
    assertObjectMatch(await response.json(), { error: "validation failed" });
  }
});

Deno.test("pagination excludes deleted rows and includes restored rows", async () => {
  const { app, token } = await authenticatedApp();
  const first = await createTask(app, token, "First task");
  const second = await createTask(app, token, "Second task");
  await createTask(app, token, "Third task");
  const headers = { authorization: `Bearer ${token}` };

  const removed = await app.request(`/api/tasks/${first}`, { method: "DELETE", headers });
  assertEquals(removed.status, 200);

  const response = await app.request("/api/tasks?page=1&limit=1", { headers });
  assertEquals(response.status, 200);
  const page: unknown = await response.json();
  assert(page !== null && typeof page === "object");
  assert("items" in page && Array.isArray(page.items));
  assertEquals(page.items.length, 1);
  assertObjectMatch(page, { page: 1, limit: 1, total: 2 });
  assertObjectMatch(page.items[0], { id: second, title: "Second task" });

  const restored = await app.request(`/api/tasks/${first}/restore`, {
    method: "POST",
    headers,
  });
  assertEquals(restored.status, 200);

  const afterRestore = await app.request("/api/tasks?page=1&limit=1", { headers });
  assertEquals(afterRestore.status, 200);
  const restoredPage: unknown = await afterRestore.json();
  assert(restoredPage !== null && typeof restoredPage === "object");
  assert("items" in restoredPage && Array.isArray(restoredPage.items));
  assertEquals(restoredPage.items.length, 1);
  assertObjectMatch(restoredPage, { page: 1, limit: 1, total: 3 });
  assertObjectMatch(restoredPage.items[0], { id: first, title: "First task" });
});
