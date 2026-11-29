// Mehmet Mert Seyhan, 2300007247
import { createRoute, z } from "@hono/zod-openapi";
import { MAX_ATTACHMENT_BYTES } from "./attachments.ts";

const Credentials = z.object({
  email: z.email().openapi({ example: "demo1@example.com" }),
  password: z.string().min(8).openapi({ format: "password", example: "DemoStudy123!" }),
}).openapi("Credentials");
const Status = z.enum(["todo", "in-progress", "done"]);
const Priority = z.enum(["low", "medium", "high"]);
const TaskInput = z.object({
  title: z.string().trim().min(1).max(100).openapi({ example: "Review SQL notes" }),
  courseCode: z.string().trim().min(1).max(20).nullable().default(null),
  dueDate: z.iso.date().nullable().default(null),
  status: Status.default("todo"),
  priority: Priority.default("medium"),
}).openapi("TaskInput");
const TaskQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: Status.optional(),
});
const TaskId = z.object({
  id: z.coerce.number().int().min(1).openapi({
    param: { name: "id", in: "path", required: true },
    example: 1,
  }),
});

const ErrorResponse = z.object({
  error: z.string(),
  issues: z.array(z.object({
    path: z.array(z.union([z.string(), z.number()])),
    message: z.string(),
  })),
}).openapi("ErrorResponse");
const TracedErrorResponse = ErrorResponse.extend({
  requestId: z.uuid(),
}).openapi("TracedErrorResponse");
export const requestIdHeaders = {
  "x-request-id": {
    description: "Server-generated UUID identifying this request",
    schema: { type: "string", format: "uuid" },
  },
} as const;
const Task = z.object({
  id: z.number().int(),
  userId: z.number().int(),
  title: z.string(),
  courseCode: z.string().nullable(),
  dueDate: z.iso.date().nullable(),
  deletedAt: z.number().int().nullable(),
  attachment: z.string().nullable(),
  completedAt: z.number().int().nullable(),
  status: Status,
  priority: Priority,
  createdAt: z.number().int(),
}).openapi("Task");
const User = z.object({ id: z.number().int(), email: z.email() }).openapi("User");
const Ok = z.object({ ok: z.boolean() });
const json = <T extends z.ZodType>(schema: T, description: string) => ({
  description,
  headers: requestIdHeaders,
  content: { "application/json": { schema } },
});
const body = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});
const badRequest = { 400: json(ErrorResponse, "Invalid body, query or task id") };
const unauthorized = { 401: json(ErrorResponse, "Missing or invalid Bearer JWT") };
const notFound = { 404: json(TracedErrorResponse, "Task not found for this user") };
const serverError = { 500: json(TracedErrorResponse, "Internal server error") };
const security = [{ Bearer: [] }];

export const routes = {
  websocket: createRoute({
    method: "get",
    path: "/ws",
    tags: ["Live updates"],
    security: [{ WebSocketToken: [] }],
    description:
      "Upgrade with a valid JWT. Receive { type, task } for this user's committed task changes. Connection closes when the JWT expires.",
    request: {
      query: z.object({ token: z.string().optional().openapi({ format: "password" }) }),
    },
    responses: {
      101: { description: "WebSocket connected", headers: requestIdHeaders },
      ...badRequest,
      ...unauthorized,
      ...serverError,
    },
  }),
  uploadAttachment: createRoute({
    method: "post",
    path: "/api/tasks/{id}/attachment",
    tags: ["Attachments"],
    security,
    request: {
      params: TaskId,
      // Binary form validation runs in the handler after the ownership check.
      body: {
        required: true,
        content: {
          "multipart/form-data": {
            schema: {
              type: "object",
              required: ["file"],
              properties: {
                file: {
                  type: "string",
                  format: "binary",
                  description: `PNG or JPEG, at most ${MAX_ATTACHMENT_BYTES} bytes`,
                },
              },
            },
          },
        },
      },
    },
    responses: {
      200: json(
        Task,
        "Attachment saved; task returned with its generated attachment name",
      ),
      ...badRequest,
      ...unauthorized,
      ...notFound,
      413: json(ErrorResponse, "File exceeds 1,000,000 bytes"),
      415: json(ErrorResponse, "Only image/png and image/jpeg are allowed"),
      ...serverError,
    },
  }),
  downloadAttachment: createRoute({
    method: "get",
    path: "/api/tasks/{id}/attachment",
    tags: ["Attachments"],
    security,
    request: { params: TaskId },
    responses: {
      200: {
        description: "Attachment bytes for the owner of an active task",
        headers: requestIdHeaders,
        content: {
          "image/png": { schema: { type: "string", format: "binary" } },
          "image/jpeg": { schema: { type: "string", format: "binary" } },
        },
      },
      ...badRequest,
      ...unauthorized,
      404: json(TracedErrorResponse, "Task or attachment not found"),
      ...serverError,
    },
  }),
  healthz: createRoute({
    method: "get",
    path: "/healthz",
    tags: ["Health"],
    responses: { 200: json(Ok, "Process is running"), ...serverError },
  }),
  readyz: createRoute({
    method: "get",
    path: "/readyz",
    tags: ["Health"],
    responses: {
      200: json(z.object({ ready: z.literal(true) }), "Database answered SELECT 1"),
      503: json(z.object({ ready: z.literal(false) }), "Database unavailable"),
    },
  }),
  adminUsers: createRoute({
    method: "get",
    path: "/api/admin/users",
    tags: ["Admin"],
    security,
    summary: "List users (admin only)",
    responses: {
      200: json(
        z.object({
          items: z.array(z.object({
            id: z.number().int(),
            email: z.email(),
            role: z.enum(["user", "admin"]),
            createdAt: z.number().int(),
          })),
        }),
        "Users without password hashes",
      ),
      ...unauthorized,
      403: json(ErrorResponse, "Authenticated user is not an admin"),
      ...serverError,
    },
  }),
  health: createRoute({
    method: "get",
    path: "/health",
    tags: ["Health"],
    responses: { 200: json(Ok, "Process is running"), ...serverError },
  }),
  register: createRoute({
    method: "post",
    path: "/auth/register",
    tags: ["Authentication"],
    request: { body: body(Credentials) },
    responses: {
      201: json(User, "User and welcome task created"),
      ...badRequest,
      409: json(ErrorResponse, "Email already registered"),
      ...serverError,
    },
  }),
  login: createRoute({
    method: "post",
    path: "/auth/login",
    tags: ["Authentication"],
    request: { body: body(Credentials) },
    responses: {
      200: json(z.object({ token: z.string() }), "JWT valid for one hour"),
      ...badRequest,
      401: json(ErrorResponse, "Invalid email or password"),
      429: {
        ...json(ErrorResponse, "Five failed logins for this email within one minute"),
        headers: {
          ...requestIdHeaders,
          "Retry-After": {
            description: "Whole seconds until another login can be checked",
            schema: { type: "string", pattern: "^[0-9]+$" },
          },
        },
      },
      ...serverError,
    },
  }),
  summary: createRoute({
    method: "get",
    path: "/api/me/summary",
    tags: ["Tasks"],
    security,
    responses: {
      200: json(
        z.object({ todo: z.number(), "in-progress": z.number(), done: z.number() }),
        "Active own tasks counted by status",
      ),
      ...unauthorized,
      ...serverError,
    },
  }),
  createTask: createRoute({
    method: "post",
    path: "/api/tasks",
    tags: ["Tasks"],
    security,
    request: { body: body(TaskInput) },
    responses: {
      201: json(Task, "Task created"),
      ...badRequest,
      ...unauthorized,
      ...serverError,
    },
  }),
  listTasks: createRoute({
    method: "get",
    path: "/api/tasks",
    tags: ["Tasks"],
    security,
    request: { query: TaskQuery },
    responses: {
      200: json(
        z.object({
          items: z.array(Task),
          page: z.number().int(),
          limit: z.number().int(),
          total: z.number().int(),
        }),
        "Page of active own tasks",
      ),
      ...badRequest,
      ...unauthorized,
      ...serverError,
    },
  }),
  readTask: createRoute({
    method: "get",
    path: "/api/tasks/{id}",
    summary: "Read an active own task (60-second KV cache)",
    tags: ["Tasks"],
    security,
    request: { params: TaskId },
    responses: {
      200: json(Task, "Active own task"),
      ...badRequest,
      ...unauthorized,
      ...notFound,
      ...serverError,
    },
  }),
  updateTask: createRoute({
    method: "put",
    path: "/api/tasks/{id}",
    tags: ["Tasks"],
    security,
    request: { params: TaskId, body: body(TaskInput) },
    responses: {
      200: json(Task, "Task replaced"),
      ...badRequest,
      ...unauthorized,
      ...notFound,
      ...serverError,
    },
  }),
  deleteTask: createRoute({
    method: "delete",
    path: "/api/tasks/{id}",
    tags: ["Tasks"],
    security,
    request: { params: TaskId },
    responses: {
      200: json(Ok, "Task soft-deleted"),
      ...badRequest,
      ...unauthorized,
      ...notFound,
      ...serverError,
    },
  }),
  restoreTask: createRoute({
    method: "post",
    path: "/api/tasks/{id}/restore",
    tags: ["Tasks"],
    security,
    request: { params: TaskId },
    responses: {
      200: json(Task, "Deleted own task restored"),
      ...badRequest,
      ...unauthorized,
      ...notFound,
      ...serverError,
    },
  }),
};
