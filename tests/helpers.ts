// Mehmet Mert Seyhan, 2300007247
import { createApp } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";

/**
 * Every test gets a fresh, empty database in its own temporary file.
 * (An in-memory database loses its tables after a transaction with libSQL,
 * so a temporary file is the safe choice.)
 */
export async function freshDatabaseApp() {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const db = createDb(`file:${file}`);
  await migrate(db);
  return { app: createApp(db), database: db };
}

export async function freshApp() {
  return (await freshDatabaseApp()).app;
}
