//Mehmet Mert Seyhan
//2300007247
import { OpenAPIHono } from "@hono/zod-openapi";
import { swaggerUI } from "@hono/swagger-ui";
import { HTTPException } from "hono/http-exception";
import { requestIdHeaders, routes } from "./openapi.ts";
import { type LogWriter, requestLogging } from "./logging.ts";
import { getConfig } from "./config.ts";
import { TaskSocketHub } from "./websocket.ts";
import { LoginRateLimiter } from "./login-rate-limit.ts";
import type { TaskCache } from "./task-cache.ts";
import {
  AttachmentStore,
  type AttachmentType,
  attachmentTypes,
  MAX_ATTACHMENT_BYTES,
} from "./attachments.ts";
import {
  checkPassword,
  hashPassword,
  requireAuth,
  requireRole,
  signToken,
  verifyToken,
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
  uploadDirectory = getConfig().uploadDir,
  sockets = new TaskSocketHub(),
  loginLimiter = new LoginRateLimiter(),
  taskCache?: TaskCache,
) {
  const attachments = new AttachmentStore(uploadDirectory);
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
  app.openAPIRegistry.registerComponent("securitySchemes", "WebSocketToken", {
    type: "apiKey",
    in: "query",
    name: "token",
    description: "JWT checked before WebSocket upgrade; query strings are not logged",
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

  app.openapi(routes.websocket, async (c) => {
    const token = c.req.valid("query").token;
    const identity = token ? await verifyToken(token, jwtSecret) : null;
    if (!identity) return c.json({ error: "unauthorized", issues: [] }, 401);
    if (c.req.header("upgrade")?.toLowerCase() !== "websocket") {
      return c.json({ error: "websocket upgrade required", issues: [] }, 400);
    }
    let upgrade;
    try {
      upgrade = Deno.upgradeWebSocket(c.req.raw);
    } catch {
      return c.json({ error: "invalid websocket handshake", issues: [] }, 400);
    }
    sockets.connect(identity.userId, upgrade.socket, identity.expiresAt);
    return upgrade.response;
  });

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

  app.openapi(routes.uploadAttachment, async (c) => {
    const { id } = c.req.valid("param");
    const own = activeOwnTask(id, c.get("userId"));
    const [existing] = await database.db.select({ id: tasks.id }).from(tasks).where(own);
    if (!existing) {
      return c.json({
        error: "task not found",
        issues: [],
        requestId: c.get("requestId"),
      }, 404);
    }
    const form = await c.req.parseBody().catch(() => ({}));
    const file = (form as Record<string, unknown>).file;
    if (!(file instanceof File)) {
      return c.json({ error: "file required", issues: [] }, 400);
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      return c.json({ error: "too large", issues: [] }, 413);
    }
    if (!attachmentTypes.includes(file.type as AttachmentType)) {
      return c.json({ error: "type not allowed", issues: [] }, 415);
    }
    const name = await attachments.save(file, file.type as AttachmentType);
    let result;
    try {
      result = await database.db.transaction(async (tx) => {
        const [current] = await tx.select({ attachment: tasks.attachment }).from(tasks)
          .where(own);
        if (!current) return null;
        const [task] = await tx.update(tasks).set({ attachment: name }).where(own)
          .returning();
        return { task, previous: current.attachment };
      });
    } catch (error) {
      await attachments.remove(name);
      throw error;
    }
    if (!result) {
      await attachments.remove(name);
      return c.json({
        error: "task not found",
        issues: [],
        requestId: c.get("requestId"),
      }, 404);
    }
    // The new attachment is already committed. Old-file cleanup must not undo success.
    await taskCache?.invalidate(result.task.userId, result.task.id);
    if (result.previous) await attachments.remove(result.previous).catch(() => {});
    sockets.publish(result.task.userId, "updated", result.task);
    return c.json(result.task, 200);
  });

  app.openapi(routes.downloadAttachment, async (c) => {
    const { id } = c.req.valid("param");
    const [task] = await database.db.select({ attachment: tasks.attachment }).from(tasks)
      .where(activeOwnTask(id, c.get("userId")));
    if (!task?.attachment) {
      return c.json({
        error: "attachment not found",
        issues: [],
        requestId: c.get("requestId"),
      }, 404);
    }
    try {
      const { bytes, type } = await attachments.read(task.attachment);
      return c.body(bytes, 200, {
        "content-type": type,
        "x-content-type-options": "nosniff",
        "cache-control": "no-store",
      });
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      return c.json({
        error: "attachment not found",
        issues: [],
        requestId: c.get("requestId"),
      }, 404);
    }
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
    return await loginLimiter.use(email, async () => {
      const retryAfter = loginLimiter.retryAfter(email);
      if (retryAfter > 0) {
        c.header("Retry-After", String(retryAfter));
        return c.json({ error: "too many login attempts", issues: [] }, 429);
      }
      const [user] = await database.db.select().from(users).where(eq(users.email, email));
      if (!user || !(await checkPassword(password, user.passwordHash))) {
        loginLimiter.recordFailure(email);
        return c.json({ error: "invalid email or password", issues: [] }, 401);
      }
      const token = await signToken(user.id, jwtSecret, user.role);
      loginLimiter.clear(email);
      return c.json({ token }, 200);
    });
  });
  app.openapi(routes.createTask, async (c) => {
    const data = c.req.valid("json");

    const [task] = await database.db.insert(tasks).values({
      ...data,
      userId: c.get("userId"),
      completedAt: data.status === "done" ? Math.floor(Date.now() / 1000) : null,
    }).returning();

    sockets.publish(task.userId, "created", task);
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
    const userId = c.get("userId");
    const load = async () => {
      const [row] = await database.db.select().from(tasks).where(
        activeOwnTask(data.id, userId),
      );
      return row;
    };
    const task = taskCache ? await taskCache.get(userId, data.id, load) : await load();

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
    const now = Math.floor(Date.now() / 1000);

    const [task] = await database.db.update(tasks)
      .set({
        ...body,
        completedAt: body.status === "done"
          ? sql`case when ${tasks.status} = 'done' then coalesce(${tasks.completedAt}, ${now}) else ${now} end`
          : null,
      })
      .where(activeOwnTask(data.id, c.get("userId")))
      .returning();

    if (!task) {
      return c.json({
        error: "task not found",
        issues: [],
        requestId: c.get("requestId"),
      }, 404);
    }

    await taskCache?.invalidate(task.userId, task.id);
    sockets.publish(task.userId, "updated", task);
    return c.json(task, 200);
  });
  app.openapi(routes.deleteTask, async (c) => {
    const data = c.req.valid("param");

    const [deleted] = await database.db.update(tasks)
      .set({ deletedAt: Math.floor(Date.now() / 1000) })
      .where(activeOwnTask(data.id, c.get("userId")))
      .returning();

    if (!deleted) {
      return c.json({
        error: "task not found",
        issues: [],
        requestId: c.get("requestId"),
      }, 404);
    }

    await taskCache?.invalidate(deleted.userId, deleted.id);
    sockets.publish(deleted.userId, "deleted", deleted);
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

    await taskCache?.invalidate(restored.userId, restored.id);
    sockets.publish(restored.userId, "restored", restored);
    return c.json(restored, 200);
  });
  app.notFound((c) =>
    c.json({ error: "not found", issues: [], requestId: c.get("requestId") }, 404)
  );

  return app;
}
