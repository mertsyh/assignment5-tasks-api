// Mehmet Mert Seyhan, 2300007247
import type { MiddlewareHandler } from "hono";
import { routePath } from "hono/route";
import type { Env } from "./auth.ts";

export type LogWriter = (line: string) => void;

export function requestLogging(write: LogWriter = console.log): MiddlewareHandler<Env> {
  return async (c, next) => {
    const start = performance.now();
    const requestId = crypto.randomUUID();
    c.set("requestId", requestId);
    c.header("x-request-id", requestId);
    try {
      await next();
    } finally {
      // Reconstructing Deno's special 101 response would break the WebSocket upgrade.
      if (c.res.status === 101) c.res.headers.set("x-request-id", requestId);
      else c.header("x-request-id", requestId);
      // Only registered templates are logged; URL parameters and unknown paths may contain secrets.
      const registered = routePath(c, -1);
      const path = registered && !registered.includes("*") ? registered : "/<unmatched>";
      write(JSON.stringify({
        requestId,
        method: c.req.method,
        path,
        status: c.res.status,
        ms: Math.round(performance.now() - start),
        ...(c.res.status === 500 ? { error: "internal_server_error" } : {}),
      }));
    }
  };
}
