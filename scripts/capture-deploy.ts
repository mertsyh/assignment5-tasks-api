// Mehmet Mert Seyhan, 2300007247
// Creates one isolated demo account on the supplied public API, using real curl.
const decoder = new TextDecoder();

async function capture(publicUrl: string | undefined) {
  if (!publicUrl) {
    throw new Error("Usage: deno task demo:deploy https://YOUR-APP.onrender.com");
  }
  const url = new URL(publicUrl);
  if (
    url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
    url.pathname !== "/"
  ) {
    throw new Error("Provide the public HTTPS origin without credentials or a path.");
  }
  const base = url.origin;
  const credentials = {
    email: `deploy-${crypto.randomUUID()}@example.com`,
    password: crypto.randomUUID() + crypto.randomUUID(),
  };
  const lines = [
    "Bonus 19: live public API verification (actual curl)",
    `Public URL: ${base}`,
    "Generated account password and JWT are omitted from this record.",
  ];

  async function request(
    method: string,
    path: string,
    expected: number,
    body?: unknown,
    token?: string,
  ): Promise<Record<string, unknown>> {
    const args = [
      "--silent",
      "--show-error",
      "--max-time",
      "180",
      "--request",
      method,
      "--write-out",
      "\n%{http_code}",
    ];
    if (body !== undefined) {
      args.push("--header", "Content-Type: application/json", "--data-binary", "@-");
    }
    if (token) args.push("--header", `Authorization: Bearer ${token}`);
    args.push(`${base}${path}`);
    const process = new Deno.Command(Deno.build.os === "windows" ? "curl.exe" : "curl", {
      args,
      stdin: "piped",
      stdout: "piped",
      stderr: "piped",
    }).spawn();
    const writer = process.stdin.getWriter();
    if (body !== undefined) {
      await writer.write(new TextEncoder().encode(JSON.stringify(body)));
    }
    await writer.close();
    const output = await process.output();
    if (!output.success) throw new Error(`curl failed for ${method} ${path}`);
    const text = decoder.decode(output.stdout);
    const split = text.lastIndexOf("\n");
    const status = Number(text.slice(split + 1));
    if (status !== expected) {
      throw new Error(`${method} ${path}: expected HTTP ${expected}, received ${status}`);
    }
    const result = JSON.parse(text.slice(0, split));
    lines.push(
      "",
      `curl ${method} ${base}${path}${token ? " (Bearer token omitted)" : ""}`,
      `HTTP ${status}`,
      path === "/auth/login" ? '{"token":"[omitted]"}' : JSON.stringify(result),
    );
    return result;
  }

  await request("GET", "/health", 200);
  await request("GET", "/readyz", 200);
  await request("POST", "/auth/register", 201, credentials);
  await request("POST", "/auth/register", 409, credentials);
  const login = await request("POST", "/auth/login", 200, credentials);
  if (typeof login.token !== "string" || !login.token) {
    throw new Error("Login did not return a JWT.");
  }
  await request("GET", "/api/tasks", 200, undefined, login.token);
  const evidence = new URL("../evidence/bonus19-deploy.txt", import.meta.url);
  await Deno.mkdir(new URL("../evidence/", import.meta.url), { recursive: true });
  await Deno.writeTextFile(evidence, lines.join("\n") + "\n");
  console.log(lines.join("\n"));
}

if (import.meta.main) {
  try {
    await capture(Deno.args[0]);
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Public API verification failed.",
    );
    Deno.exitCode = 1;
  }
}
