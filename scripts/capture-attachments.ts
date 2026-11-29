// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals } from "@std/assert";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.ts";
import { signToken } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";
import { tasks, users } from "../src/schema.ts";

const root = await Deno.makeTempDir();
const database = createDb(`file:${join(root, "proof.db")}`);
await migrate(database);
const [owner, other] = await database.db.insert(users).values([
  { email: "upload-proof@example.com", passwordHash: "unused-proof-hash" },
  { email: "other-upload@example.com", passwordHash: "unused-proof-hash" },
]).returning();
const [task] = await database.db.insert(tasks).values({
  userId: owner.id,
  title: "Upload proof",
}).returning();
const secret = "temporary-upload-proof-secret-32-bytes";
const token = await signToken(owner.id, secret);
const otherToken = await signToken(other.id, secret);
const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen() {} },
  createApp(database, secret, undefined, join(root, "uploads")).fetch,
);
const base = `http://127.0.0.1:${server.addr.port}`;
const curl = Deno.build.os === "windows" ? "curl.exe" : "curl";
const path = `/api/tasks/${task.id}/attachment`;
const directory = new URL("../evidence/attachments/", import.meta.url);
await Deno.mkdir(directory, { recursive: true });
const sample = new Uint8Array(
  Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP0sAAAAASUVORK5CYII=",
    ),
    (char) => char.charCodeAt(0),
  ),
);
const samplePath = fileURLToPath(new URL("sample.png", directory));
await Deno.writeFile(samplePath, sample);
const largePath = join(root, "large.png");
await Deno.writeFile(largePath, new Uint8Array(1_000_001));
const lines = [
  "Bonus 12: attachment curl checks (temporary database and upload directory)",
];

async function record(label: string, expected: number, form: string[], auth = token) {
  const result = await new Deno.Command(curl, {
    args: [
      "-sS",
      "-X",
      "POST",
      "-H",
      `Authorization: Bearer ${auth}`,
      ...form,
      "--write-out",
      "\n%{http_code}",
      `${base}${path}`,
    ],
    stdout: "piped",
    stderr: "piped",
  }).output();
  assertEquals(result.code, 0, new TextDecoder().decode(result.stderr));
  const text = new TextDecoder().decode(result.stdout);
  const split = text.lastIndexOf("\n");
  assertEquals(Number(text.slice(split + 1)), expected);
  lines.push("", label, `HTTP ${expected}`, text.slice(0, split));
}
try {
  await record("Upload PNG", 200, ["-F", `file=@${samplePath};type=image/png`]);
  const headersPath = join(root, "download-headers.txt");
  const download = await new Deno.Command(curl, {
    args: [
      "-sS",
      "-D",
      headersPath,
      "-H",
      `Authorization: Bearer ${token}`,
      `${base}${path}`,
    ],
    stdout: "piped",
    stderr: "piped",
  }).output();
  assertEquals(download.code, 0);
  assertEquals(download.stdout, sample);
  const headers = await Deno.readTextFile(headersPath);
  assert(headers.startsWith("HTTP/1.1 200"));
  assert(/content-type: image\/png/i.test(headers));
  const digest = await crypto.subtle.digest("SHA-256", download.stdout);
  const hash = Array.from(
    new Uint8Array(digest),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
  lines.push(
    "",
    "Download PNG",
    "HTTP 200; content-type: image/png",
    `${download.stdout.length} bytes; identical to uploaded bytes; SHA-256 ${hash}`,
  );
  await record("Missing file field", 400, ["-F", "note=no-file"]);
  await record("File exceeds 1,000,000 bytes", 413, [
    "-F",
    `file=@${largePath};type=image/png`,
  ]);
  await record("Unsupported MIME type", 415, [
    "-F",
    `file=@${samplePath};type=text/plain`,
  ]);
  await record("Another user cannot replace the attachment", 404, [
    "-F",
    `file=@${samplePath};type=image/png`,
  ], otherToken);
  await Deno.writeTextFile(
    new URL("../bonus12-attachments.txt", directory),
    `${lines.join("\n")}\n`,
  );
  console.log(lines.join("\n"));
} finally {
  await server.shutdown();
  database.client.close();
}
