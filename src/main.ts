// Mehmet Mert Seyhan, 2300007247
import { getConfig } from "./config.ts";
import { createApp } from "./app.ts";
import { createDb, migrate } from "./db.ts";
import { AttachmentStore } from "./attachments.ts";
import { runPurgeJob } from "./purge.ts";
import { TaskSocketHub } from "./websocket.ts";

try {
  const config = getConfig();
  const database = createDb(config.databaseUrl);
  const cronController = new AbortController();
  const sockets = new TaskSocketHub();
  try {
    await migrate(database);
    Deno.cron(
      "purge old done tasks",
      "0 3 * * *",
      { signal: cronController.signal },
      async () => {
        await runPurgeJob(database, 30, {
          attachments: new AttachmentStore(config.uploadDir),
          sockets,
        });
      },
    ).catch(() =>
      console.error(JSON.stringify({ job: "purge", error: "cron_registration_failed" }))
    );
    const server = Deno.serve(
      { port: config.port },
      createApp(database, config.jwtSecret, undefined, config.uploadDir, sockets).fetch,
    );
    await server.finished;
  } finally {
    cronController.abort();
    sockets.closeAll();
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
