// Mehmet Mert Seyhan, 2300007247
import { fileURLToPath } from "node:url";

const project = fileURLToPath(new URL("../", import.meta.url));
const decoder = new TextDecoder();

async function docker(args: string[], env?: Record<string, string>): Promise<string> {
  const result = await new Deno.Command("docker", {
    args,
    cwd: project,
    env,
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!result.success) {
    throw new Error(`docker ${args[0]} failed: ${decoder.decode(result.stderr).trim()}`);
  }
  return decoder.decode(result.stdout).trim();
}

async function register(base: string, expected: number): Promise<string> {
  const result = await new Deno.Command(
    Deno.build.os === "windows" ? "curl.exe" : "curl",
    {
      args: [
        "--silent",
        "--show-error",
        "--max-time",
        "15",
        "--header",
        "Content-Type: application/json",
        "--data-binary",
        JSON.stringify({ email: "docker-proof@example.com", password: "DockerDemo123!" }),
        "--write-out",
        "\n%{http_code}",
        `${base}/auth/register`,
      ],
      stdout: "piped",
      stderr: "piped",
    },
  ).output();
  if (!result.success) throw new Error(`curl failed: ${decoder.decode(result.stderr)}`);
  const output = decoder.decode(result.stdout);
  const split = output.lastIndexOf("\n");
  const status = Number(output.slice(split + 1));
  if (status !== expected) {
    throw new Error(`Expected HTTP ${expected}, received ${output}`);
  }
  return `HTTP ${status}\n${output.slice(0, split)}`;
}

async function ready(base: string) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/readyz`, {
        signal: AbortSignal.timeout(1_000),
      });
      await response.body?.cancel();
      if (response.ok) return;
    } catch {
      // A newly started container may not be listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("Container did not become ready within 60 seconds.");
}

async function capture() {
  let serverVersion: string;
  try {
    serverVersion = await docker(["version", "--format", "{{.Server.Version}}"]);
  } catch {
    throw new Error("Docker is unavailable. Install/start Docker Desktop, then retry.");
  }
  console.log("Building tasks-api (this can take several minutes on the first run)...");
  const build = await new Deno.Command("docker", {
    args: ["build", "--tag", "tasks-api", "."],
    cwd: project,
    stdout: "inherit",
    stderr: "inherit",
  }).spawn().status;
  if (!build.success) {
    throw new Error("Docker build failed; no successful proof recorded.");
  }

  const suffix = crypto.randomUUID();
  const volume = `tasks-proof-${suffix}`;
  const containers = new Set<string>();
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)))
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const lines = [
    "Bonus 17: Docker (actual Docker and curl output)",
    `Docker server: ${serverVersion}`,
    `Image ID: ${await docker(["image", "inspect", "tasks-api", "--format", "{{.Id}}"])}
Image size (bytes): ${await docker([
      "image",
      "inspect",
      "tasks-api",
      "--format",
      "{{.Size}}",
    ])}
Named volume: ${volume}`,
  ];

  async function start(number: number) {
    const name = `tasks-proof-${suffix}-${number}`;
    await docker([
      "run",
      "--detach",
      "--rm",
      "--name",
      name,
      "--publish",
      "127.0.0.1::8000",
      "--mount",
      `type=volume,source=${volume},target=/data`,
      "--env",
      "JWT_SECRET",
      "tasks-api",
    ], { JWT_SECRET: secret });
    containers.add(name);
    const port = await docker(["port", name, "8000/tcp"]);
    if (!/^127\.0\.0\.1:\d+$/.test(port)) throw new Error(`Unexpected port: ${port}`);
    const base = `http://${port}`;
    await ready(base);
    const uid = await docker(["exec", name, "id", "-u"]);
    if (!/^\d+$/.test(uid) || Number(uid) === 0) {
      throw new Error(`Expected a non-root UID, received ${uid}`);
    }
    lines.push("", `Container ${number}: readyz HTTP 200; UID ${uid}`);
    return { name, base };
  }

  await docker(["volume", "create", volume]);
  try {
    const first = await start(1);
    lines.push("First registration:", await register(first.base, 201));
    await docker(["stop", "--time", "10", first.name]);
    containers.delete(first.name);
    lines.push("Stopped and removed first container; kept the named volume.");
    const second = await start(2);
    lines.push("Same registration in a new container:", await register(second.base, 409));
    lines.push("The existing user survived container removal and recreation.");
  } finally {
    for (const name of containers) await docker(["rm", "--force", name]);
    await docker(["volume", "rm", volume]);
  }
  lines.push(
    "",
    "Removed only the demo containers and demo volume; kept tasks-api image.",
  );
  await Deno.mkdir(new URL("../evidence/", import.meta.url), { recursive: true });
  await Deno.writeTextFile(
    new URL("../evidence/bonus17-docker.txt", import.meta.url),
    lines.join("\n") + "\n",
  );
  console.log(lines.join("\n"));
}

if (import.meta.main) {
  try {
    await capture();
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Docker demonstration failed.",
    );
    Deno.exitCode = 1;
  }
}
