// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { parseConfig } from "../src/config.ts";

Deno.test("configuration validates defaults and converts explicit environment values", () => {
  const defaults = parseConfig({});
  assertEquals(defaults.port, 8000);
  assertEquals(defaults.databaseUrl, "file:./tasks.db");
  assertEquals(defaults.appEnv, "development");
  assertEquals(defaults.jwtSecret, "dev-secret");
  assert(Object.isFrozen(defaults));
  assertEquals(
    parseConfig({
      PORT: "8080",
      DATABASE_URL: "file:./demo.db",
      APP_ENV: "test",
      JWT_SECRET: "test-secret",
      ADMIN_EMAIL: "admin@example.com",
      UPLOAD_DIR: "./custom-uploads",
    }),
    {
      port: 8080,
      databaseUrl: "file:./demo.db",
      databaseAuthToken: undefined,
      appEnv: "test",
      jwtSecret: "test-secret",
      adminEmail: "admin@example.com",
      uploadDir: "./custom-uploads",
      kvPath: "./.cache/tasks-cache.sqlite3",
    },
  );
});

Deno.test("remote libSQL configuration requires a token and keeps local defaults", () => {
  const config = parseConfig({
    DATABASE_URL: "libsql://assignment5-example.turso.io",
    DATABASE_AUTH_TOKEN: "test-remote-token",
  });
  assertEquals(config.databaseUrl, "libsql://assignment5-example.turso.io");
  assertEquals(config.databaseAuthToken, "test-remote-token");
  assertEquals(parseConfig({ DATABASE_AUTH_TOKEN: "" }).databaseAuthToken, undefined);
  for (const DATABASE_AUTH_TOKEN of [undefined, "", " "]) {
    assertThrows(
      () =>
        parseConfig({
          DATABASE_URL: "libsql://assignment5-example.turso.io",
          DATABASE_AUTH_TOKEN,
        }),
      Error,
      "DATABASE_AUTH_TOKEN",
    );
  }
});

Deno.test("remote database URL rejects embedded secrets and reports fields safely", () => {
  for (
    const DATABASE_URL of [
      "libsql://",
      "libsql://user:private-value@example.turso.io",
      "libsql://example.turso.io?authToken=private-value",
      "libsql://example.turso.io/#private-value",
      "libsql://example.turso.io/path",
      "libsql://example.turso.io\nmalformed",
    ]
  ) {
    const error = assertThrows(
      () => parseConfig({ DATABASE_URL, DATABASE_AUTH_TOKEN: "private-token" }),
      Error,
      "DATABASE_URL",
    );
    assert(!error.message.includes("private-value"));
    assert(!error.message.includes("private-token"));
  }
});

Deno.test("configuration rejects bad ports, database URLs, environments and empty secrets", () => {
  const invalid = [
    { PORT: "abc" },
    { PORT: "0" },
    { PORT: "65536" },
    { PORT: "1.5" },
    { PORT: "" },
    { DATABASE_URL: "https://example.com/db" },
    { DATABASE_URL: "" },
    { DATABASE_URL: "file:./bad\ndb" },
    { APP_ENV: "prod" },
    { JWT_SECRET: " " },
    { UPLOAD_DIR: "" },
    { KV_PATH: "" },
    { UPLOAD_DIR: "bad\0directory" },
    { ADMIN_EMAIL: "invalid" },
  ];
  for (const environment of invalid) {
    const error = assertThrows(
      () => parseConfig(environment),
      Error,
      "Invalid configuration:",
    );
    assert(error.message.includes(Object.keys(environment)[0]));
  }
});

Deno.test("production rejects missing, default and short secrets without exposing values", () => {
  for (const JWT_SECRET of [undefined, "dev-secret", "short-sensitive-value"]) {
    const error = assertThrows(
      () => parseConfig({ APP_ENV: "production", JWT_SECRET }),
      Error,
      "JWT_SECRET",
    );
    if (JWT_SECRET) assert(!error.message.includes(JWT_SECRET));
  }
  const jwtSecret = "a-production-test-secret-at-least-32-bytes";
  assertEquals(
    parseConfig({ APP_ENV: "production", JWT_SECRET: jwtSecret }).jwtSecret,
    jwtSecret,
  );
});

Deno.test("startup refuses invalid configuration before creating the database", async () => {
  const directory = await Deno.makeTempDir();
  for (const scenario of ["port", "production-secret"]) {
    const file = `${directory}/${scenario}.db`;
    const sensitive = "private-test-value-that-must-not-be-printed";
    const output = await new Deno.Command(Deno.execPath(), {
      args: ["run", "-A", new URL("../src/main.ts", import.meta.url).href],
      env: {
        PORT: scenario === "port" ? "bad-port" : "8000",
        DATABASE_URL: `file:${file}`,
        APP_ENV: scenario === "port" ? "test" : "production",
        JWT_SECRET: scenario === "port" ? sensitive : "dev-secret",
      },
      stdout: "piped",
      stderr: "piped",
    }).output();
    assertEquals(output.code, 1);
    const text = new TextDecoder().decode(output.stderr);
    assert(text.includes("Invalid configuration:"));
    assert(text.includes(scenario === "port" ? "PORT" : "JWT_SECRET"));
    assert(!text.includes(sensitive));
    assert(!text.includes("dev-secret"));
    assertEquals(output.stdout.length, 0);
    await assertRejects(() => Deno.stat(file), Deno.errors.NotFound);
  }
});
