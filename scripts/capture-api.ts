// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals } from "@std/assert";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";

// Record real curl responses against an isolated database, leaving tasks.db unchanged.
const directory = new URL("../evidence/api/", import.meta.url);
await Deno.mkdir(directory, { recursive: true });
const bodies = {
  "credentials.json": { email: "curl-demo@example.com", password: "test-password-123" },
  "create-task.json": {
    title: "Read SQLite notes",
    status: "in-progress",
    priority: "high",
    courseCode: "SEN0415",
    dueDate: "2030-12-01",
  },
  "update-task.json": {
    title: "Finish SQLite notes",
    status: "done",
    priority: "high",
    courseCode: "SEN0415",
    dueDate: "2030-12-01",
  },
};
for (const [name, body] of Object.entries(bodies)) {
  await Deno.writeTextFile(
    new URL(name, directory),
    `${JSON.stringify(body, null, 2)}\n`,
  );
}

const file = await Deno.makeTempFile({ suffix: ".db" });
const database = createDb(`file:${file}`);
await migrate(database);
const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen() {} },
  createApp(database).fetch,
);
const base = `http://127.0.0.1:${server.addr.port}`;
const curl = Deno.build.os === "windows" ? "curl.exe" : "curl";
const transcript = [
  "# Recorded API session",
  "",
  "Actual curl responses from a temporary empty database.",
  `The temporary server used ${base} and was shut down after the session.`,
  "The JWT below expires after one hour; its user was created in a temporary database.",
  "For normal local requests, set `$BASE` to `http://localhost:8000`.",
  "The request bodies are in `evidence/api/`.",
];
let token = "";

async function request(
  title: string,
  method: string,
  path: string,
  expectedStatus: number,
  authenticated = false,
  bodyFile?: keyof typeof bodies,
): Promise<unknown> {
  const args = ["-sS", "-X", method, "--write-out", "\n%{http_code}"];
  let command = `${curl} -sS -X ${method} "$BASE${path}"`;
  if (authenticated) {
    args.push("-H", `Authorization: Bearer ${token}`);
    command += ' -H "Authorization: Bearer $TOKEN"';
  }
  if (bodyFile) {
    args.push(
      "-H",
      "content-type: application/json",
      "--data-binary",
      `@${fileURLToPath(new URL(bodyFile, directory))}`,
    );
    command +=
      ` -H "content-type: application/json" --data-binary "@evidence/api/${bodyFile}"`;
  }
  args.push(`${base}${path}`);

  const output = await new Deno.Command(curl, { args, stdout: "piped", stderr: "piped" })
    .output();
  assertEquals(output.code, 0, new TextDecoder().decode(output.stderr));
  const text = new TextDecoder().decode(output.stdout);
  const split = text.lastIndexOf("\n");
  const status = Number(text.slice(split + 1));
  const body = text.slice(0, split);
  assertEquals(status, expectedStatus, title);
  transcript.push(
    "",
    `## ${title}`,
    "",
    "```powershell",
    command,
    "```",
    "",
    "```text",
    `HTTP ${status}`,
    body,
    "```",
  );
  console.log(`${title}: HTTP ${status}`);
  return JSON.parse(body);
}

try {
  await request("Health", "GET", "/health", 200);
  await request("Register", "POST", "/auth/register", 201, false, "credentials.json");
  const login = await request(
    "Login",
    "POST",
    "/auth/login",
    200,
    false,
    "credentials.json",
  );
  assert(login !== null && typeof login === "object");
  assert("token" in login && typeof login.token === "string");
  token = login.token;
  transcript.push("", "Use the returned token as `$TOKEN` in the following requests.");

  const created = await request(
    "Create a task",
    "POST",
    "/api/tasks",
    201,
    true,
    "create-task.json",
  );
  assert(created !== null && typeof created === "object");
  assert("id" in created && typeof created.id === "number");
  const path = `/api/tasks/${created.id}`;

  await request(
    "List tasks with pagination and a filter",
    "GET",
    "/api/tasks?page=1&limit=2&status=in-progress",
    200,
    true,
  );
  await request("Read one task", "GET", path, 200, true);
  await request("Update a task", "PUT", path, 200, true, "update-task.json");
  await request("Task summary", "GET", "/api/me/summary", 200, true);
  await request("Soft delete a task", "DELETE", path, 200, true);
  await request("Read after deleting", "GET", path, 404, true);
  await request("Restore a task", "POST", `${path}/restore`, 200, true);

  await Deno.writeTextFile(
    new URL("session.md", directory),
    `${transcript.join("\n")}\n`,
  );
} finally {
  await server.shutdown();
  database.client.close();
}
