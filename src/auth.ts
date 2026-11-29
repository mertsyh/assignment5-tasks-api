// Mehmet Mert Seyhan, 2300007247
import bcrypt from "bcryptjs";
import { jwtVerify, SignJWT } from "jose";
import type { MiddlewareHandler } from "hono";
import type { Role } from "./schema.ts";
import { getConfig } from "./config.ts";
export const hashPassword = (plain: string) => bcrypt.hash(plain, 10);
export const checkPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash);

export function signToken(
  userId: number,
  secret = getConfig().jwtSecret,
  role: Role = "user",
): Promise<string> {
  return new SignJWT({ role }).setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(String(userId)).setIssuedAt().setExpirationTime("1h")
    .setJti(crypto.randomUUID()).sign(new TextEncoder().encode(secret));
}

export async function verifyToken(
  token: string,
  secret = getConfig().jwtSecret,
): Promise<{ userId: number; role: Role; expiresAt: number } | null> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ["HS256"],
      requiredClaims: ["sub", "exp", "iat", "role"],
    });
    const userId = Number(payload.sub);
    if (
      !/^\d+$/.test(payload.sub ?? "") || !Number.isSafeInteger(userId) || userId <= 0
    ) return null;
    if (payload.role !== "user" && payload.role !== "admin") return null;
    if (typeof payload.exp !== "number") return null;
    return { userId, role: payload.role, expiresAt: payload.exp };
  } catch {
    return null;
  }
}

export type Env = {
  Variables: {
    userId: number;
    role: Role;
    requestId: string;
  };
};

export function requireAuth(secret: string): MiddlewareHandler<Env> {
  return async (c, next) => {
    const authorization = c.req.header("authorization") ?? "";
    const token = authorization.match(/^Bearer (\S+)$/i)?.[1];

    const identity = token ? await verifyToken(token, secret) : null;

    if (identity === null) {
      return c.json({
        error: "unauthorized",
        issues: [],
      }, 401);
    }

    c.set("userId", identity.userId);
    c.set("role", identity.role);
    await next();
  };
}

export function requireRole(...roles: Role[]): MiddlewareHandler<Env> {
  return async (c, next) => {
    const role = c.get("role");
    if (!c.get("userId") || !role) {
      return c.json({ error: "unauthenticated", issues: [] }, 401);
    }
    if (!roles.includes(role)) {
      return c.json({ error: "forbidden", issues: [] }, 403);
    }
    await next();
  };
}
