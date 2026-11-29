// Mehmet Mert Seyhan, 2300007247
import { getConfig } from "./config.ts";
import { createApp } from "./app.ts";
import { createDb, migrate } from "./db.ts";

try {
  const config = getConfig();
  const database = createDb(config.databaseUrl);
  try {
    await migrate(database);
    const server = Deno.serve(
      { port: config.port },
      createApp(database, config.jwtSecret).fetch,
    );
    await server.finished;
  } finally {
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
