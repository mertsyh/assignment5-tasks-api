// Mehmet Mert Seyhan, 2300007247
import { createDb, migrate } from "../src/db.ts";
import { getConfig } from "../src/config.ts";

const database = createDb(getConfig().databaseUrl);

try {
  await migrate(database);
  console.log("Database migrations applied.");
} finally {
  database.client.close();
}
