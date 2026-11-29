// Mehmet Mert Seyhan, 2300007247
import bcrypt from "bcryptjs";
import { jwtVerify, SignJWT } from "jose";
import type { MiddlewareHandler } from "hono";
export const hashPassword = (plain: string) => bcrypt.hash(plain, 10);
export const checkPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash);

export function readJwtSecret(
  secret = Deno.env.get("JWT_SECRET") ?? "dev-secret",
  appEnv = Deno.env.get("APP_ENV"),
) {
  if (
    !secret.trim() || (appEnv === "production" &&
      (secret === "dev-secret" || new TextEncoder().encode(secret).length < 32))
  ) {
    throw new Error(
      "JWT_SECRET must be set to a secret of at least 32 bytes in production.",
    );
  }
  return secret;
}

export function signToken(userId: number, secret = readJwtSecret()): Promise<string> {
  return new SignJWT({}).setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(String(userId)).setIssuedAt().setExpirationTime("1h")
    .setJti(crypto.randomUUID()).sign(new TextEncoder().encode(secret));
}

export async function verifyToken(
  token: string,
  secret = readJwtSecret(),
): Promise<number | null> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ["HS256"],
      requiredClaims: ["sub", "exp", "iat"],
    });
    const userId = Number(payload.sub);
    return /^\d+$/.test(payload.sub ?? "") && Number.isSafeInteger(userId) && userId > 0
      ? userId
      : null;
  } catch {
    return null;
  }
}

export type Env = {
  Variables: {
    userId: number;
  };
};

export function requireAuth(secret: string): MiddlewareHandler<Env> {
  return async (c, next) => {
    const authorization = c.req.header("authorization") ?? "";
    const token = authorization.match(/^Bearer (\S+)$/i)?.[1];

    const userId = token ? await verifyToken(token, secret) : null;

    if (userId === null) {
      return c.json({
        error: "unauthorized",
        issues: [],
      }, 401);
    }

    c.set("userId", userId);
    await next();
  };
}
