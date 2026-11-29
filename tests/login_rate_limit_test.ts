// Mehmet Mert Seyhan, 2300007247
import { assert, assertEquals } from "@std/assert";
import { createApp } from "../src/app.ts";
import { hashPassword } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";
import { LoginRateLimiter } from "../src/login-rate-limit.ts";
import { users } from "../src/schema.ts";
import { TaskSocketHub } from "../src/websocket.ts";
import { QueryRecorder } from "../scripts/compare-summary.ts";
import { withTimeout } from "../scripts/websocket-client.ts";

const email = "limited@example.com";
const password = "CorrectPassword123!";
async function fixture() {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const recorder = new QueryRecorder();
  const database = createDb(`file:${file}`, recorder);
  await migrate(database);
  const passwordHash = await hashPassword(password);
  await database.db.insert(users).values([
    { email, passwordHash },
    { email: "other@example.com", passwordHash },
  ]);
  let clock = 1_000_000;
  const limiter = new LoginRateLimiter(() => clock);
  const logs: string[] = [];
  const app = createApp(
    database,
    "rate-test-secret-at-least-32-bytes",
    (line) => {
      logs.push(line);
    },
    undefined,
    new TaskSocketHub(),
    limiter,
  );
  const login = async (inputPassword = "WrongPassword123!", inputEmail = email) =>
    await app.request("/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: inputEmail, password: inputPassword }),
    });
  const failures = async (count: number, inputEmail = email) => {
    for (let i = 0; i < count; i++) {
      assertEquals((await login(undefined, inputEmail)).status, 401);
    }
  };
  recorder.clear();
  return {
    database,
    recorder,
    limiter,
    logs,
    app,
    login,
    failures,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

Deno.test("five login failures block the sixth even with the correct password before a database lookup", async () => {
  const f = await fixture();
  try {
    await f.failures(5);
    f.recorder.clear();
    const response = await f.login(password);
    assertEquals(response.status, 429);
    assertEquals(response.headers.get("retry-after"), "60");
    assert(response.headers.get("x-request-id"));
    assertEquals(await response.json(), { error: "too many login attempts", issues: [] });
    assertEquals(f.recorder.entries.length, 0);
    assertEquals(JSON.parse(f.logs.at(-1)!).status, 429);
    assert(f.logs.every((line) => !line.includes(password) && !line.includes(email)));
  } finally {
    f.database.client.close();
  }
});

Deno.test("successful login clears earlier failures", async () => {
  const f = await fixture();
  try {
    await f.failures(4);
    const success = await f.login(password);
    assertEquals(success.status, 200);
    assert(typeof (await success.json()).token === "string");
    await f.failures(5);
    assertEquals((await f.login(password)).status, 429);
  } finally {
    f.database.client.close();
  }
});

Deno.test("Retry-After counts down, blocked attempts do not extend the window, and exact expiry resets it", async () => {
  const f = await fixture();
  try {
    await f.failures(1);
    f.advance(59_000);
    await f.failures(4);
    assertEquals((await f.login(password)).headers.get("retry-after"), "1");
    f.advance(999);
    assertEquals((await f.login(password)).headers.get("retry-after"), "1");
    f.advance(1);
    assertEquals((await f.login()).status, 401);
    await f.failures(4);
    const blocked = await f.login(password);
    assertEquals(blocked.status, 429);
    assertEquals(blocked.headers.get("retry-after"), "60");
    f.advance(60_000);
    assertEquals((await f.login(password)).status, 200);
  } finally {
    f.database.client.close();
  }
});

Deno.test("email counters are independent, case variants share a counter, and unknown emails are limited too", async () => {
  const f = await fixture();
  try {
    await f.failures(4, email.toUpperCase());
    await f.failures(1);
    assertEquals((await f.login(password)).status, 429);
    assertEquals((await f.login(password, "other@example.com")).status, 200);
    await f.failures(5, "missing@example.com");
    assertEquals((await f.login(password, "missing@example.com")).status, 429);
  } finally {
    f.database.client.close();
  }
});

Deno.test("invalid login bodies do not consume failure counts", async () => {
  const f = await fixture();
  try {
    for (let i = 0; i < 6; i++) {
      const response = await f.app.request("/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: i % 2 ? "{" : JSON.stringify({ email, password: "short" }),
      });
      assertEquals(response.status, 400);
    }
    assertEquals(f.recorder.entries.length, 0);
    assertEquals((await f.login(password)).status, 200);
  } finally {
    f.database.client.close();
  }
});

Deno.test("parallel failed logins cannot bypass the per-email limit", async () => {
  const f = await fixture();
  try {
    const responses = await Promise.all(Array.from({ length: 8 }, () => f.login()));
    assertEquals(responses.filter((response) => response.status === 401).length, 5);
    assertEquals(responses.filter((response) => response.status === 429).length, 3);
    assertEquals(f.recorder.entries.length, 5);
  } finally {
    f.database.client.close();
  }
});

Deno.test("database errors release the email queue without counting a password failure", async () => {
  const f = await fixture();
  try {
    f.database.client.close();
    assertEquals((await withTimeout(f.login(password))).status, 500);
    assertEquals((await withTimeout(f.login(password))).status, 500);
    assertEquals(f.limiter.retryAfter(email), 0);
  } finally {
    f.database.client.close();
  }
});
