// Mehmet Mert Seyhan, 2300007247
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

// Worked example: the users table.
export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: text("role", { enum: ["user", "admin"] }).notNull().default("user"),
  // A SQL default runs for every row. A JavaScript Date.now() here would run once.
  createdAt: integer("created_at").notNull().default(sql`(strftime('%s','now'))`),
});

export type Role = typeof users.$inferSelect.role;

// The sessions table is given: a login makes a row, a token finds it.
export const sessions = sqliteTable("sessions", {
  token: text("token").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id),
  expiresAt: integer("expires_at").notNull(),
});

export const tasks = sqliteTable("tasks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id),
  title: text("title").notNull(),
  courseCode: text("course_code"),
  dueDate: text("due_date"),
  deletedAt: integer("deleted_at"),
  attachment: text("attachment"),
  completedAt: integer("completed_at"),
  status: text("status", { enum: ["todo", "in-progress", "done"] })
    .notNull().default("todo"),
  priority: text("priority", { enum: ["low", "medium", "high"] })
    .notNull().default("medium"),
  createdAt: integer("created_at").notNull().default(sql`(strftime('%s','now'))`),
}, (table) => [index("idx_tasks_user_status").on(table.userId, table.status)]);
// "todo" | "in-progress" | "done". A task belongs to one user (userId).
