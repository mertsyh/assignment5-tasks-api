//Mehmet Mert Seyhan
//2300007247
import { Hono } from "hono";
import { z } from "zod";
import {
  checkPassword,
  hashPassword,
  readJwtSecret,
  requireAuth,
  signToken,
} from "./auth.ts";
import type { Env } from "./auth.ts";
import type { Db } from "./db.ts";
import { tasks, users } from "./schema.ts";
import { getTaskSummary } from "./summary.ts";
import { and, asc, count, eq, isNotNull, isNull } from "drizzle-orm";
const Credentials = z.object({
  email: z.email(),
  password: z.string().min(8),
});
const TaskInput = z.object({
  title: z.string().trim().min(1).max(100),
  courseCode: z.string().trim().min(1).max(20).nullable().default(null),
  dueDate: z.iso.date().nullable().default(null),
  status: z.enum(["todo", "in-progress", "done"]).default("todo"),
  priority: z.enum(["low", "medium", "high"]).default("medium"),
});
const TaskQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["todo", "in-progress", "done"]).optional(),
});
const TaskId = z.object({
  id: z.coerce.number().int().min(1),
});

const activeOwnTask = (id: number, userId: number) =>
  and(eq(tasks.id, id), eq(tasks.userId, userId), isNull(tasks.deletedAt));
export function createApp(database: Db, jwtSecret = readJwtSecret()) {
  const app = new Hono<Env>();
  app.use("/api/*", requireAuth(jwtSecret));
  app.onError((error, c) => {
    console.error("Unhandled API error:", error);

    return c.json({
      error: "internal server error",
      issues: [],
    }, 500);
  });

  app.get("/health", (c) => c.json({ ok: true }));

  app.get("/api/me/summary", async (c) => {
    return c.json(await getTaskSummary(database, c.get("userId")), 200);
  });

  app.post("/auth/register", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = Credentials.safeParse(body);

    if (!parsed.success) {
      return c.json({
        error: "validation failed",
        issues: parsed.error.issues,
      }, 400);
    }

    const { email, password } = parsed.data;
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

  app.post("/auth/login", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = Credentials.safeParse(body);

    if (!parsed.success) {
      return c.json({
        error: "validation failed",
        issues: parsed.error.issues,
      }, 400);
    }

    const { email, password } = parsed.data;

    const [user] = await database.db.select()
      .from(users)
      .where(eq(users.email, email));

    if (!user || !(await checkPassword(password, user.passwordHash))) {
      return c.json({
        error: "invalid email or password",
        issues: [],
      }, 401);
    }

    const token = await signToken(user.id, jwtSecret);

    return c.json({ token }, 200);
  });
  app.post("/api/tasks", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = TaskInput.safeParse(body);

    if (!parsed.success) {
      return c.json({
        error: "validation failed",
        issues: parsed.error.issues,
      }, 400);
    }

    const [task] = await database.db.insert(tasks).values({
      ...parsed.data,
      userId: c.get("userId"),
    }).returning();

    return c.json(task, 201);
  });
  app.get("/api/tasks", async (c) => {
    const parsed = TaskQuery.safeParse(c.req.query());

    if (!parsed.success) {
      return c.json({
        error: "validation failed",
        issues: parsed.error.issues,
      }, 400);
    }

    const { page, limit, status } = parsed.data;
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
    });
  });
  app.get("/api/tasks/:id", async (c) => {
    const parsed = TaskId.safeParse(c.req.param());

    if (!parsed.success) {
      return c.json({
        error: "validation failed",
        issues: parsed.error.issues,
      }, 400);
    }

    const [task] = await database.db.select()
      .from(tasks)
      .where(activeOwnTask(parsed.data.id, c.get("userId")));

    if (!task) {
      return c.json({
        error: "task not found",
        issues: [],
      }, 404);
    }

    return c.json(task, 200);
  });
  app.put("/api/tasks/:id", async (c) => {
    const parsedId = TaskId.safeParse(c.req.param());

    if (!parsedId.success) {
      return c.json({
        error: "validation failed",
        issues: parsedId.error.issues,
      }, 400);
    }

    const body = await c.req.json().catch(() => null);
    const parsedBody = TaskInput.safeParse(body);

    if (!parsedBody.success) {
      return c.json({
        error: "validation failed",
        issues: parsedBody.error.issues,
      }, 400);
    }

    const [task] = await database.db.update(tasks)
      .set(parsedBody.data)
      .where(activeOwnTask(parsedId.data.id, c.get("userId")))
      .returning();

    if (!task) {
      return c.json({
        error: "task not found",
        issues: [],
      }, 404);
    }

    return c.json(task, 200);
  });
  app.delete("/api/tasks/:id", async (c) => {
    const parsed = TaskId.safeParse(c.req.param());

    if (!parsed.success) {
      return c.json({
        error: "validation failed",
        issues: parsed.error.issues,
      }, 400);
    }

    const [deleted] = await database.db.update(tasks)
      .set({ deletedAt: Math.floor(Date.now() / 1000) })
      .where(activeOwnTask(parsed.data.id, c.get("userId")))
      .returning({ id: tasks.id });

    if (!deleted) {
      return c.json({
        error: "task not found",
        issues: [],
      }, 404);
    }

    return c.json({ ok: true }, 200);
  });

  app.post("/api/tasks/:id/restore", async (c) => {
    const parsed = TaskId.safeParse(c.req.param());

    if (!parsed.success) {
      return c.json({
        error: "validation failed",
        issues: parsed.error.issues,
      }, 400);
    }

    const [restored] = await database.db.update(tasks)
      .set({ deletedAt: null })
      .where(and(
        eq(tasks.id, parsed.data.id),
        eq(tasks.userId, c.get("userId")),
        isNotNull(tasks.deletedAt),
      ))
      .returning();

    if (!restored) {
      return c.json({ error: "task not found", issues: [] }, 404);
    }

    return c.json(restored, 200);
  });
  app.notFound((c) => c.json({ error: "not found", issues: [] }, 404));

  return app;
}
