// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals, assertRejects } from "@std/assert";
import { createApp } from "../src/app.ts";
import { getConfig } from "../src/config.ts";
import { createDb } from "../src/db.ts";

const config = getConfig();
const file = await Deno.makeTempFile({ suffix: ".db" });
const database = createDb(`file:${file}`);
const app = createApp(database, config.jwtSecret);
const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, app.fetch);
const base = `http://127.0.0.1:${server.addr.port}`;
const curl = Deno.build.os === "windows" ? "curl.exe" : "curl";
const lines = [
  "Bonus 11: health, readiness and configuration (temporary databases)",
  `Validated environment from --env-file: ${config.appEnv}`,
];

async function record(path: string, expected: number) {
  const result = await new Deno.Command(curl, {
    args: ["-sS", "--write-out", "\n%{http_code}", `${base}${path}`],
    stdout: "piped",
    stderr: "piped",
  }).output();
  assertEquals(result.code, 0);
  const text = new TextDecoder().decode(result.stdout);
  const split = text.lastIndexOf("\n");
  assertEquals(Number(text.slice(split + 1)), expected);
  lines.push(`GET ${path}: HTTP ${expected}`, text.slice(0, split));
}

try {
  await record("/healthz", 200);
  await record("/readyz", 200);
  database.client.close();
  lines.push("Closed the temporary database client:");
  await record("/readyz", 503);
  await record("/healthz", 200);

  const directory = await Deno.makeTempDir();
  for (const scenario of ["bad-port", "default-production-secret"]) {
    const file = `${directory}/${scenario}.db`;
    const result = await new Deno.Command(Deno.execPath(), {
      args: ["run", "-A", new URL("../src/main.ts", import.meta.url).href],
      env: {
        PORT: scenario === "bad-port" ? "wrong" : "8000",
        DATABASE_URL: `file:${file}`,
        APP_ENV: scenario === "bad-port" ? "test" : "production",
        JWT_SECRET: scenario === "bad-port" ? "temporary-proof-secret" : "dev-secret",
      },
      stdout: "piped",
      stderr: "piped",
    }).output();
    assertEquals(result.code, 1);
    const message = new TextDecoder().decode(result.stderr).trim();
    assert(message.startsWith("Invalid configuration:"));
    await assertRejects(() => Deno.stat(file), Deno.errors.NotFound);
    lines.push(
      `Startup ${scenario}: exit ${result.code}`,
      message,
      "Database file was not created.",
    );
  }
  const evidence = new URL("../evidence/", import.meta.url);
  await Deno.mkdir(evidence, { recursive: true });
  await Deno.writeTextFile(
    new URL("bonus11-health.txt", evidence),
    `${lines.join("\n")}\n`,
  );
  console.log(lines.join("\n"));
} finally {
  await server.shutdown();
  database.client.close();
}
