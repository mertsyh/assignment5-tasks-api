// Mehmet Mert Seyhan, 2300007247
import { getConfig } from "./config.ts";
import { createApp } from "./app.ts";
import { createDb, migrate } from "./db.ts";
import { AttachmentStore } from "./attachments.ts";
import { runPurgeJob } from "./purge.ts";
import { TaskSocketHub } from "./websocket.ts";
import { TaskCache } from "./task-cache.ts";
import { dirname } from "node:path";

try {
  const config = getConfig();
  const database = createDb(config.databaseUrl, false, config.databaseAuthToken);
  const cronController = new AbortController();
  const sockets = new TaskSocketHub();
  let kv: Deno.Kv | undefined;
  try {
    await migrate(database);
    await Deno.mkdir(dirname(config.kvPath), { recursive: true });
    kv = await Deno.openKv(config.kvPath);
    const cache = new TaskCache(kv, config.databaseUrl);
    Deno.cron(
      "purge old done tasks",
      "0 3 * * *",
      { signal: cronController.signal },
      async () => {
        await runPurgeJob(database, 30, {
          attachments: new AttachmentStore(config.uploadDir),
          sockets,
          cache,
        });
      },
    ).catch(() =>
      console.error(JSON.stringify({ job: "purge", error: "cron_registration_failed" }))
    );
    const server = Deno.serve(
      { port: config.port },
      createApp(
        database,
        config.jwtSecret,
        undefined,
        config.uploadDir,
        sockets,
        undefined,
        cache,
      ).fetch,
    );
    await server.finished;
  } finally {
    cronController.abort();
    sockets.closeAll();
    kv?.close();
    database.client.close();
  }
} catch (error) {
  console.error(
    error instanceof Error && error.message.startsWith("Invalid configuration:")
      ? error.message
      : "Server startup failed.",
  );
  Deno.exitCode = 1;
}
