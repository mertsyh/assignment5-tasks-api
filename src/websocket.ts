// Mehmet Mert Seyhan, 2300007247
import type { tasks } from "./schema.ts";

export type TaskChange = "created" | "updated" | "deleted" | "restored";
export type TaskEvent = { type: TaskChange; task: typeof tasks.$inferSelect };

/** Connections are isolated by user, and exist only in this API process. */
export class TaskSocketHub {
  private clients = new Map<number, Set<WebSocket>>();

  connect(userId: number, socket: WebSocket, expiresAt: number) {
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    const remove = () => {
      clearTimeout(expiryTimer);
      const sockets = this.clients.get(userId);
      sockets?.delete(socket);
      if (sockets?.size === 0) this.clients.delete(userId);
    };
    socket.addEventListener("open", () => {
      const remaining = expiresAt * 1000 - Date.now();
      if (remaining <= 0) {
        socket.close(1008, "Token expired");
        return;
      }
      const sockets = this.clients.get(userId) ?? new Set<WebSocket>();
      sockets.add(socket);
      this.clients.set(userId, sockets);
      expiryTimer = setTimeout(() => {
        remove();
        socket.close(1008, "Token expired");
      }, Math.min(remaining, 2_147_483_647));
    });
    socket.addEventListener("close", remove);
    socket.addEventListener("error", remove);
  }

  publish(userId: number, type: TaskChange, task: TaskEvent["task"]) {
    const sockets = this.clients.get(userId);
    if (!sockets) return;
    const message = JSON.stringify({ type, task } satisfies TaskEvent);
    for (const socket of sockets) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      try {
        socket.send(message);
      } catch {
        // A disconnected client must not turn a committed change into HTTP 500.
        sockets.delete(socket);
        try {
          socket.close();
        } catch { /* Already closed. */ }
      }
    }
    if (sockets.size === 0) this.clients.delete(userId);
  }

  connectionCount(userId: number): number {
    return this.clients.get(userId)?.size ?? 0;
  }

  closeAll() {
    for (const sockets of this.clients.values()) {
      for (const socket of sockets) socket.close(1001, "Server stopping");
    }
  }
}
