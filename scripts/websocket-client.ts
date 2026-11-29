// Mehmet Mert Seyhan, 2300007247
import type { TaskEvent } from "../src/websocket.ts";

export async function withTimeout<T>(promise: Promise<T>, ms = 3000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("WebSocket operation timed out")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** A small real client shared by the demo and integration tests. */
export class TaskSocketClient {
  readonly socket: WebSocket;
  readonly opened: Promise<void>;
  readonly closed: Promise<CloseEvent>;
  readonly messages: TaskEvent[] = [];
  private queue: TaskEvent[] = [];
  private waiting: {
    resolve: (event: TaskEvent) => void;
    reject: (error: Error) => void;
  }[] = [];

  constructor(url: string) {
    this.socket = new WebSocket(url);
    this.opened = new Promise((resolve, reject) => {
      this.socket.addEventListener("open", () => resolve(), { once: true });
      this.socket.addEventListener(
        "error",
        () => reject(new Error("WebSocket connection failed")),
        { once: true },
      );
    });
    this.closed = new Promise((resolve) => {
      this.socket.addEventListener("close", (event) => {
        for (const waiter of this.waiting.splice(0)) {
          waiter.reject(new Error("WebSocket closed"));
        }
        resolve(event);
      }, { once: true });
    });
    this.socket.addEventListener("message", (message) => {
      const event: TaskEvent = JSON.parse(String(message.data));
      this.messages.push(event);
      const waiter = this.waiting.shift();
      if (waiter) waiter.resolve(event);
      else this.queue.push(event);
    });
  }

  next(): Promise<TaskEvent> {
    const event = this.queue.shift();
    if (event) return Promise.resolve(event);
    return withTimeout(
      new Promise<TaskEvent>((resolve, reject) => this.waiting.push({ resolve, reject })),
    );
  }

  async close() {
    if (this.socket.readyState !== WebSocket.CLOSED) this.socket.close();
    await withTimeout(this.closed);
  }
}
