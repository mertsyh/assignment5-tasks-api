// Mehmet Mert Seyhan, 2300007247
import { z } from "zod";

function isDatabaseUrl(value: string): boolean {
  if (value.startsWith("file:")) return value.length > 5;
  try {
    const url = new URL(value);
    return url.protocol === "libsql:" && url.hostname.length > 0 &&
      !url.username && !url.password && !url.search && !url.hash &&
      (url.pathname === "" || url.pathname === "/");
  } catch {
    return false;
  }
}

const ConfigSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8000),
  DATABASE_URL: z.string().trim().refine(
    isDatabaseUrl,
    "must be a file: SQLite URL or a libsql:// host without credentials or query parameters",
  )
    .refine((value) => !/[\r\n\0]/.test(value), "must not contain control characters")
    .default("file:./tasks.db"),
  DATABASE_AUTH_TOKEN: z.string().trim().optional(),
  JWT_SECRET: z.string().refine((value) => value.trim().length > 0, "must not be empty")
    .default("dev-secret"),
  APP_ENV: z.enum(["development", "test", "production"]).default("development"),
  ADMIN_EMAIL: z.email().optional(),
  KV_PATH: z.string().trim().min(1).regex(
    /^[^\r\n\0]+$/,
    "must not contain control characters",
  )
    .default("./.cache/tasks-cache.sqlite3"),
  UPLOAD_DIR: z.string().trim().min(1).regex(
    /^[^\r\n\0]+$/,
    "must not contain control characters",
  )
    .default("./uploads"),
}).superRefine((config, context) => {
  if (config.DATABASE_URL.startsWith("libsql:") && !config.DATABASE_AUTH_TOKEN) {
    context.addIssue({
      code: "custom",
      path: ["DATABASE_AUTH_TOKEN"],
      message: "is required for a remote libSQL database",
    });
  }
  if (
    config.APP_ENV === "production" &&
    (config.JWT_SECRET === "dev-secret" ||
      new TextEncoder().encode(config.JWT_SECRET).length < 32)
  ) {
    context.addIssue({
      code: "custom",
      path: ["JWT_SECRET"],
      message: "must be a non-default secret of at least 32 bytes in production",
    });
  }
});

/** Pure validation; error messages name fields without echoing their values. */
export function parseConfig(environment: Record<string, string | undefined>) {
  const result = ConfigSchema.safeParse(environment);
  if (!result.success) {
    throw new Error(
      `Invalid configuration: ${
        result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; ")
      }`,
    );
  }
  const values = result.data;
  return Object.freeze({
    port: values.PORT,
    databaseUrl: values.DATABASE_URL,
    databaseAuthToken: values.DATABASE_AUTH_TOKEN || undefined,
    jwtSecret: values.JWT_SECRET,
    appEnv: values.APP_ENV,
    adminEmail: values.ADMIN_EMAIL,
    uploadDir: values.UPLOAD_DIR,
    kvPath: values.KV_PATH,
  });
}

export type Config = ReturnType<typeof parseConfig>;
let cached: Config | undefined;

/** Read each setting once per process, after Deno has loaded any --env-file. */
export function getConfig(): Config {
  return cached ??= parseConfig({
    PORT: Deno.env.get("PORT"),
    DATABASE_URL: Deno.env.get("DATABASE_URL"),
    DATABASE_AUTH_TOKEN: Deno.env.get("DATABASE_AUTH_TOKEN"),
    JWT_SECRET: Deno.env.get("JWT_SECRET"),
    APP_ENV: Deno.env.get("APP_ENV"),
    ADMIN_EMAIL: Deno.env.get("ADMIN_EMAIL"),
    UPLOAD_DIR: Deno.env.get("UPLOAD_DIR"),
    KV_PATH: Deno.env.get("KV_PATH"),
  });
}
