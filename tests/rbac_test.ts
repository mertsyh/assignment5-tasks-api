// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals, assertRejects } from "@std/assert";
import { Hono } from "hono";
import { decodeJwt, SignJWT } from "jose";
import { promoteAdmin } from "../scripts/promote-admin.ts";
import { createApp } from "../src/app.ts";
import { type Env, requireRole, signToken, verifyToken } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";
import { tasks, users } from "../src/schema.ts";

const secret = "rbac-test-signing-key-at-least-32-bytes";
const credentials = { email: "admin-test@example.com", password: "AdminTest123!" };
const jsonHeaders = { "content-type": "application/json" };

async function fixture() {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const url = `file:${file}`;
  const database = createDb(url);
  await migrate(database);
  const app = createApp(database, secret);
  const response = await app.request("/auth/register", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ ...credentials, role: "admin" }),
  });
  assertEquals(response.status, 201);
  const login = async () => {
    const response = await app.request("/auth/login", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify(credentials),
    });
    assertEquals(response.status, 200);
    return (await response.json()).token as string;
  };
  return { database, url, app, login };
}

Deno.test("admin users route returns 401 without authentication", async () => {
  const { database, app } = await fixture();
  try {
    const attempts: HeadersInit[] = [{}, { authorization: "Bearer invalid" }];
    for (const headers of attempts) {
      const response = await app.request("/api/admin/users", { headers });
      assertEquals(response.status, 401);
      assertEquals(await response.json(), { error: "unauthorized", issues: [] });
    }
  } finally {
    database.client.close();
  }
});

Deno.test("registration cannot select admin role and normal users receive 403", async () => {
  const { database, app, login } = await fixture();
  try {
    const [user] = await database.db.select().from(users);
    assertEquals(user.role, "user");
    const token = await login();
    assertEquals(decodeJwt(token).role, "user");
    const response = await app.request("/api/admin/users", {
      headers: { authorization: `Bearer ${token}` },
    });
    assertEquals(response.status, 403);
    assertEquals(await response.json(), { error: "forbidden", issues: [] });
  } finally {
    database.client.close();
  }
});

Deno.test("promoted admin receives 200 without password hashes and rerunning preserves records", async () => {
  const { database, app, url, login } = await fixture();
  try {
    const before = await database.db.select().from(users);
    const beforeTasks = await database.db.select().from(tasks);
    const oldToken = await login();
    await promoteAdmin(credentials.email, url);
    await promoteAdmin(credentials.email, url);
    assertEquals(await database.db.select().from(users), [{
      ...before[0],
      role: "admin",
    }]);
    assertEquals(await database.db.select().from(tasks), beforeTasks);
    assertEquals(
      (await app.request("/api/admin/users", {
        headers: { authorization: `Bearer ${oldToken}` },
      })).status,
      403,
    );
    const token = await login();
    assertEquals(decodeJwt(token).role, "admin");
    const response = await app.request("/api/admin/users", {
      headers: { authorization: `Bearer ${token}` },
    });
    assertEquals(response.status, 200);
    const body = await response.json();
    assertEquals(body.items, [{
      id: before[0].id,
      email: before[0].email,
      role: "admin",
      createdAt: before[0].createdAt,
    }]);
    assert(!JSON.stringify(body).includes(before[0].passwordHash));
  } finally {
    database.client.close();
  }
});

Deno.test("role middleware alone returns 401 for missing identity", async () => {
  const app = new Hono<Env>();
  app.use("*", requireRole("admin"));
  app.get("/", (c) => c.json({ ok: true }));
  const response = await app.request("/");
  assertEquals(response.status, 401);
  assertEquals(await response.json(), { error: "unauthenticated", issues: [] });
});

Deno.test("missing and invalid JWT roles are rejected and editing role breaks the signature", async () => {
  for (const role of [undefined, "owner", 1, null]) {
    const token = await new SignJWT({ role }).setProtectedHeader({ alg: "HS256" })
      .setSubject("1").setIssuedAt().setExpirationTime("1h")
      .sign(new TextEncoder().encode(secret));
    assertEquals(await verifyToken(token, secret), null);
  }
  const token = await signToken(1, secret);
  const parts = token.split(".");
  const payload = { ...decodeJwt(token), role: "admin" };
  parts[1] = btoa(JSON.stringify(payload)).replaceAll("+", "-").replaceAll("/", "_")
    .replace(/=+$/, "");
  assertEquals(await verifyToken(parts.join("."), secret), null);
});

Deno.test("admin promotion refuses unknown or invalid emails without creating users", async () => {
  const { database, url } = await fixture();
  try {
    const before = await database.db.select().from(users);
    await assertRejects(() => promoteAdmin(undefined, url), Error, "ADMIN_EMAIL");
    await assertRejects(() => promoteAdmin("invalid", url), Error, "ADMIN_EMAIL");
    await assertRejects(
      () => promoteAdmin("missing@example.com", url),
      Error,
      "register",
    );
    assertEquals(await database.db.select().from(users), before);
  } finally {
    database.client.close();
  }
});

Deno.test("admin role does not bypass task ownership", async () => {
  const { database, app, login, url } = await fixture();
  try {
    await promoteAdmin(credentials.email, url);
    const [other] = await database.db.insert(users).values({
      email: "other-rbac@example.com",
      passwordHash: "unused-test-hash",
    }).returning();
    const [task] = await database.db.insert(tasks).values({
      userId: other.id,
      title: "Other user's private task",
    }).returning();
    const headers = { ...jsonHeaders, authorization: `Bearer ${await login()}` };
    const list = await app.request("/api/tasks", { headers });
    assert(
      (await list.json()).items.every((row: { userId: number }) =>
        row.userId !== other.id
      ),
    );
    for (const method of ["GET", "PUT", "DELETE"]) {
      const response = await app.request(`/api/tasks/${task.id}`, {
        method,
        headers,
        body: method === "PUT" ? JSON.stringify({ title: "Changed" }) : undefined,
      });
      assertEquals(response.status, 404);
    }
  } finally {
    database.client.close();
  }
});
