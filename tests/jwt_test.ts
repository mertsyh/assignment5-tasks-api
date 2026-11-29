// Mehmet Mert Seyhan, 2300007247
import { assertEquals, assertThrows } from "@std/assert";
import { decodeJwt, SignJWT } from "jose";
import { createApp } from "../src/app.ts";
import { readJwtSecret, signToken, verifyToken } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";
import { QueryRecorder } from "../scripts/compare-summary.ts";
import { freshDatabaseApp } from "./helpers.ts";

const secret = "test-secret-at-least-32-bytes-long";
const signed = (sub: string, expires = "1h", key = secret) =>
  new SignJWT({ role: "user" }).setProtectedHeader({ alg: "HS256" }).setSubject(sub)
    .setIssuedAt().setExpirationTime(expires).sign(new TextEncoder().encode(key));

for (
  const kind of ["tampered", "expired", "other-secret", "invalid-subject", "malformed"]
) {
  Deno.test(`JWT rejects ${kind} token with 401`, async () => {
    const { database } = await freshDatabaseApp();
    try {
      let token = await signed("1");
      if (kind === "tampered") {
        const parts = token.split(".");
        parts[2] = (parts[2][0] === "A" ? "B" : "A") + parts[2].slice(1);
        token = parts.join(".");
      }
      if (kind === "expired") token = await signed("1", "-1s");
      if (kind === "other-secret") token = await signed("1", "1h", "another-test-secret");
      if (kind === "invalid-subject") token = await signed("1.5");
      if (kind === "malformed") token = "not-a-jwt";
      assertEquals(await verifyToken(token, secret), null);
      const response = await createApp(database, secret).request("/api/tasks", {
        headers: { authorization: `Bearer ${token}` },
      });
      assertEquals(response.status, 401);
    } finally {
      database.client.close();
    }
  });
}

Deno.test("JWT expires after one hour and authentication makes no database queries", async () => {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const logger = new QueryRecorder();
  const database = createDb(`file:${file}`, logger);
  try {
    await migrate(database);
    const token = await signToken(7, secret);
    const claims = decodeJwt(token);
    assertEquals(claims.sub, "7");
    assertEquals(claims.exp! - claims.iat!, 3600);
    logger.clear();
    const response = await createApp(database, secret).request("/api/tasks", {
      headers: { authorization: `Bearer ${token}` },
    });
    assertEquals(response.status, 200);
    assertEquals(logger.entries.length, 2); // list and count only
    assertEquals(
      (await database.client.execute("SELECT * FROM sessions")).rows.length,
      0,
    );
  } finally {
    database.client.close();
  }
});

Deno.test("production refuses default or short JWT secrets", () => {
  assertThrows(() => readJwtSecret("dev-secret", "production"), Error, "JWT_SECRET");
  assertThrows(() => readJwtSecret("short", "production"), Error, "JWT_SECRET");
  assertEquals(readJwtSecret(secret, "production"), secret);
});

Deno.test("JWT requires expiry and issued-at claims", async () => {
  for (
    const claims of [{ sub: "1", role: "user" }, {
      sub: "1",
      role: "user",
      exp: 4000000000,
    }]
  ) {
    const token = await new SignJWT(claims).setProtectedHeader({ alg: "HS256" })
      .sign(new TextEncoder().encode(secret));
    assertEquals(await verifyToken(token, secret), null);
  }
});

Deno.test("legacy session tokens are rejected without deleting stored sessions", async () => {
  const { app, database } = await freshDatabaseApp();
  try {
    await database.client.execute({
      sql: "INSERT INTO users (email, password_hash) VALUES (?, ?)",
      args: ["legacy-jwt@example.com", "unused-test-hash"],
    });
    await database.client.execute({
      sql: "INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)",
      args: ["legacy-session-token", 1, 4000000000],
    });
    const response = await app.request("/api/tasks", {
      headers: { authorization: "Bearer legacy-session-token" },
    });
    assertEquals(response.status, 401);
    assertEquals(
      (await database.client.execute("SELECT * FROM sessions")).rows.length,
      1,
    );
  } finally {
    database.client.close();
  }
});
