// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals } from "@std/assert";
import { createApp } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";

const file = await Deno.makeTempFile({ suffix: ".db" });
const databaseUrl = `file:${file}`;
const database = createDb(databaseUrl);
await migrate(database);
const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen() {} },
  createApp(database).fetch,
);
const base = `http://127.0.0.1:${server.addr.port}`;
const curl = Deno.build.os === "windows" ? "curl.exe" : "curl";
const lines = ["Bonus 9: RBAC (real curl against a temporary database)"];
const jsonHeaders = { "content-type": "application/json" };
const accounts = ["admin-proof@example.com", "user-proof@example.com"];
const credentials = (email: string) => ({ email, password: "RbacProof123!" });
async function login(email: string) {
  const response = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(credentials(email)),
  });
  assertEquals(response.status, 200);
  return (await response.json()).token as string;
}
async function record(label: string, expected: number, token?: string) {
  const args = ["-sS", "-X", "GET", "--write-out", "\n%{http_code}"];
  if (token) args.push("-H", `Authorization: Bearer ${token}`);
  args.push(`${base}/api/admin/users`);
  const output = await new Deno.Command(curl, { args, stdout: "piped", stderr: "piped" })
    .output();
  assertEquals(output.code, 0, new TextDecoder().decode(output.stderr));
  const text = new TextDecoder().decode(output.stdout);
  const split = text.lastIndexOf("\n");
  assertEquals(Number(text.slice(split + 1)), expected);
  const body = text.slice(0, split);
  if (expected === 200) {
    const parsed = JSON.parse(body);
    assertEquals(parsed.items.length, 2);
    assert(
      parsed.items.every((user: Record<string, unknown>) =>
        !Object.hasOwn(user, "passwordHash")
      ),
    );
  }
  lines.push("", label, `HTTP ${expected}`, body);
}
try {
  for (const email of accounts) {
    const registered = await fetch(`${base}/auth/register`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify(credentials(email)),
    });
    assertEquals(registered.status, 201);
    await registered.text();
  }
  await record("No token", 401);
  await record("Normal user token", 403, await login(accounts[1]));
  for (let run = 1; run <= 2; run++) {
    const promotion = await new Deno.Command(Deno.execPath(), {
      args: ["task", "admin:promote"],
      env: { ADMIN_EMAIL: accounts[0], DATABASE_URL: databaseUrl },
      stdout: "piped",
      stderr: "piped",
    }).output();
    assertEquals(promotion.code, 0, new TextDecoder().decode(promotion.stderr));
    lines.push(
      "",
      `Admin promotion run ${run}:`,
      new TextDecoder().decode(promotion.stdout).trim(),
    );
  }
  await record("Admin token after a new login", 200, await login(accounts[0]));
  const directory = new URL("../evidence/", import.meta.url);
  await Deno.mkdir(directory, { recursive: true });
  await Deno.writeTextFile(
    new URL("bonus9-rbac.txt", directory),
    `${lines.join("\n")}\n`,
  );
  console.log(lines.join("\n"));
} finally {
  await server.shutdown();
  database.client.close();
}
