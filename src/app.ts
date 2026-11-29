//Mehmet Mert Seyhan
//2300007247
import { OpenAPIHono } from "@hono/zod-openapi";
import { swaggerUI } from "@hono/swagger-ui";
import { HTTPException } from "hono/http-exception";
import { requestIdHeaders, routes } from "./openapi.ts";
import { type LogWriter, requestLogging } from "./logging.ts";
import { getConfig } from "./config.ts";
import {
  checkPassword,
  hashPassword,
  requireAuth,
  requireRole,
  signToken,
} from "./auth.ts";
import type { Env } from "./auth.ts";
import type { Db } from "./db.ts";
import { tasks, users } from "./schema.ts";
import { getTaskSummary } from "./summary.ts";
import { and, asc, count, eq, isNotNull, isNull, sql } from "drizzle-orm";
const activeOwnTask = (id: number, userId: number) =>
  and(eq(tasks.id, id), eq(tasks.userId, userId), isNull(tasks.deletedAt));
export function createApp(
  database: Db,
  jwtSecret = getConfig().jwtSecret,
  writeLog?: LogWriter,
) {
  const app = new OpenAPIHono<Env>({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation failed", issues: result.error.issues }, 400);
      }
    },
  });
  app.use("*", requestLogging(writeLog));
  app.openAPIRegistry.registerComponent("securitySchemes", "Bearer", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
  });
  app.doc("/openapi.json", {
    openapi: "3.0.0",
    info: { title: "Tasks API", version: "1.0.0" },
  });
  app.get("/docs", swaggerUI({ url: "/openapi.json" }));
  app.openAPIRegistry.registerPath({
    method: "get",
    path: "/openapi.json",
    tags: ["Documentation"],
    responses: {
      200: {
        description: "OpenAPI document",
        headers: requestIdHeaders,
        content: {
          "application/json": { schema: { type: "object" } },
        },
      },
    },
  });
  app.openAPIRegistry.registerPath({
    method: "get",
    path: "/docs",
    tags: ["Documentation"],
    responses: {
      200: {
        description: "Swagger UI",
        headers: requestIdHeaders,
        content: {
          "text/html": { schema: { type: "string" } },
        },
      },
    },
  });
  app.use("/api/*", requireAuth(jwtSecret));
  app.use("/api/admin/*", requireRole("admin"));
  app.onError((error, c) => {
    if (error instanceof HTTPException && [400, 415].includes(error.status)) {
      return c.json({ error: "validation failed", issues: [] }, 400);
    }
    return c.json({
      error: "internal server error",
      issues: [],
      requestId: c.get("requestId"),
    }, 500);
  });

  app.openapi(routes.health, (c) => c.json({ ok: true }, 200));

  app.openapi(routes.healthz, (c) => c.json({ ok: true }, 200));
  app.openapi(routes.readyz, async (c) => {
    c.header("cache-control", "no-store");
    try {
      await database.db.run(sql`SELECT 1`);
      return c.json({ ready: true }, 200);
    } catch {
      return c.json({ ready: false }, 503);
    }
  });

  app.openapi(routes.summary, async (c) => {
    return c.json(await getTaskSummary(database, c.get("userId")), 200);
  });

  app.openapi(routes.adminUsers, async (c) => {
    const items = await database.db.select({
      id: users.id,
      email: users.email,
      role: users.role,
      createdAt: users.createdAt,
    }).from(users).orderBy(asc(users.id));
    return c.json({ items }, 200);
  });

  app.openapi(routes.register, async (c) => {
    const data = c.req.valid("json");

    const { email, password } = data;
    const passwordHash = await hashPassword(password);

    const user = await database.db.transaction(async (tx) => {
      const [created] = await tx.insert(users).values({
        email,
        passwordHash,
      }).onConflictDoNothing({ target: users.email })
        .returning({ id: users.id, email: users.email });

      if (!created) return undefined;

      await tx.insert(tasks).values({
        userId: created.id,
        title: "Welcome! Add your first study task",
      });

      return created;
    });

    if (!user) {
      return c.json({
        error: "email already registered",
        issues: [],
      }, 409);
    }

    return c.json(user, 201);
  });

  app.openapi(routes.login, async (c) => {
    const data = c.req.valid("json");

    const { email, password } = data;

    const [user] = await database.db.select()
      .from(users)
      .where(eq(users.email, email));

    if (!user || !(await checkPassword(password, user.passwordHash))) {
      return c.json({
        error: "invalid email or password",
        issues: [],
      }, 401);
    }

    const token = await signToken(user.id, jwtSecret, user.role);

    return c.json({ token }, 200);
  });
  app.openapi(routes.createTask, async (c) => {
    const data = c.req.valid("json");

    const [task] = await database.db.insert(tasks).values({
      ...data,
      userId: c.get("userId"),
    }).returning();

    return c.json(task, 201);
  });
  app.openapi(routes.listTasks, async (c) => {
    const data = c.req.valid("query");

    const { page, limit, status } = data;
    const userId = c.get("userId");

    const condition = and(
      eq(tasks.userId, userId),
      isNull(tasks.deletedAt),
      status === undefined ? undefined : eq(tasks.status, status),
    );

    const items = await database.db.select()
      .from(tasks)
      .where(condition)
      .orderBy(asc(tasks.id))
      .limit(limit)
      .offset((page - 1) * limit);

    const [summary] = await database.db.select({
      total: count(),
    }).from(tasks).where(condition);

    return c.json({
      items,
      page,
      limit,
      total: summary?.total ?? 0,
    }, 200);
  });
  app.openapi(routes.readTask, async (c) => {
    const data = c.req.valid("param");

    const [task] = await database.db.select()
      .from(tasks)
      .where(activeOwnTask(data.id, c.get("userId")));

    if (!task) {
      return c.json({
        error: "task not found",
        issues: [],
        requestId: c.get("requestId"),
      }, 404);
    }

    return c.json(task, 200);
  });
  app.openapi(routes.updateTask, async (c) => {
    const data = c.req.valid("param");
    const body = c.req.valid("json");

    const [task] = await database.db.update(tasks)
      .set(body)
      .where(activeOwnTask(data.id, c.get("userId")))
      .returning();

    if (!task) {
      return c.json({
        error: "task not found",
        issues: [],
        requestId: c.get("requestId"),
      }, 404);
    }

    return c.json(task, 200);
  });
  app.openapi(routes.deleteTask, async (c) => {
    const data = c.req.valid("param");

    const [deleted] = await database.db.update(tasks)
      .set({ deletedAt: Math.floor(Date.now() / 1000) })
      .where(activeOwnTask(data.id, c.get("userId")))
      .returning({ id: tasks.id });

    if (!deleted) {
      return c.json({
        error: "task not found",
        issues: [],
        requestId: c.get("requestId"),
      }, 404);
    }

    return c.json({ ok: true }, 200);
  });

  app.openapi(routes.restoreTask, async (c) => {
    const data = c.req.valid("param");

    const [restored] = await database.db.update(tasks)
      .set({ deletedAt: null })
      .where(and(
        eq(tasks.id, data.id),
        eq(tasks.userId, c.get("userId")),
        isNotNull(tasks.deletedAt),
      ))
      .returning();

    if (!restored) {
      return c.json({
        error: "task not found",
        issues: [],
        requestId: c.get("requestId"),
      }, 404);
    }

    return c.json(restored, 200);
  });
  app.notFound((c) =>
    c.json({ error: "not found", issues: [], requestId: c.get("requestId") }, 404)
  );

  return app;
}
