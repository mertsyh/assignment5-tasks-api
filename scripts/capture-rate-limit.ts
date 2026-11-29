// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals } from "@std/assert";
import { join } from "node:path";
import { createApp } from "../src/app.ts";
import { hashPassword } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";
import { LoginRateLimiter } from "../src/login-rate-limit.ts";
import { users } from "../src/schema.ts";
import { TaskSocketHub } from "../src/websocket.ts";

const root = await Deno.makeTempDir();
const database = createDb(`file:${join(root, "proof.db")}`);
await migrate(database);
const email = "limit-proof@example.com";
const password = "LimitProof123!";
const passwordHash = await hashPassword(password);
await database.db.insert(users).values({ email, passwordHash });
const wrongFile = join(root, "wrong.json");
const correctFile = join(root, "correct.json");
await Deno.writeTextFile(
  wrongFile,
  JSON.stringify({ email, password: "WrongProof123!" }),
);
await Deno.writeTextFile(correctFile, JSON.stringify({ email, password }));
let clock = Date.now();
const limiter = new LoginRateLimiter(() => clock);
const logs: string[] = [];
const app = createApp(
  database,
  "temporary-rate-proof-secret-32-bytes",
  (line) => {
    logs.push(line);
  },
  join(root, "uploads"),
  new TaskSocketHub(),
  limiter,
);
const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, app.fetch);
const base = `http://127.0.0.1:${server.addr.port}`;
const curl = Deno.build.os === "windows" ? "curl.exe" : "curl";
const lines = [
  "Bonus 15: rate limit (real curl, temporary database, controlled clock)",
  "Clock advances explicitly below; the demo does not wait a real minute.",
];
async function request(
  label: string,
  file: string,
  expected: number,
  retryAfter?: number,
) {
  const headersPath = join(root, "headers.txt");
  const result = await new Deno.Command(curl, {
    args: [
      "-sS",
      "-X",
      "POST",
      "-D",
      headersPath,
      "-H",
      "content-type: application/json",
      "--data-binary",
      `@${file}`,
      "--write-out",
      "\n%{http_code}",
      `${base}/auth/login`,
    ],
    stdout: "piped",
    stderr: "piped",
  }).output();
  assertEquals(result.code, 0, new TextDecoder().decode(result.stderr));
  const text = new TextDecoder().decode(result.stdout);
  const split = text.lastIndexOf("\n");
  assertEquals(Number(text.slice(split + 1)), expected);
  const body = JSON.parse(text.slice(0, split));
  const headers = await Deno.readTextFile(headersPath);
  const retry = headers.match(/^retry-after:\s*(\d+)/im)?.[1];
  lines.push(`${label}: HTTP ${expected}${retry ? `; Retry-After: ${retry}` : ""}`);
  if (retryAfter !== undefined) assertEquals(Number(retry), retryAfter);
  if (expected === 200) {
    assert(typeof body.token === "string");
    assert(logs.every((line) => !line.includes(body.token)));
    lines.push("JWT received (omitted from report).");
  } else {
    lines.push(JSON.stringify(body));
  }
}
try {
  for (let attempt = 1; attempt <= 5; attempt++) {
    await request(`Wrong password ${attempt}`, wrongFile, 401);
  }
  await request("Attempt 6, correct password", correctFile, 429, 60);
  clock += 59_001;
  lines.push("Advanced controlled clock by 59,001 ms:");
  await request("Correct password before expiry", correctFile, 429, 1);
  clock += 999;
  lines.push("Advanced controlled clock by another 999 ms (exact 60-second boundary):");
  await request("Correct password at expiry", correctFile, 200);
  assert(
    logs.every((line) =>
      !line.includes(password) && !line.includes(passwordHash) && !line.includes(email)
    ),
  );
  lines.push("Verified request logs omit email, password, password hash and JWT.");
  const directory = new URL("../evidence/", import.meta.url);
  await Deno.mkdir(directory, { recursive: true });
  await Deno.writeTextFile(
    new URL("bonus15-rate-limit.txt", directory),
    `${lines.join("\n")}\n`,
  );
  console.log(lines.join("\n"));
} finally {
  await server.shutdown();
  database.client.close();
}
