// Mehmet Mert Seyhan, 2300007247
import { createDb, migrate } from "../src/db.ts";
import { getConfig } from "../src/config.ts";

const config = getConfig();
const database = createDb(config.databaseUrl, false, config.databaseAuthToken);

try {
  await migrate(database);
  console.log("Database migrations applied.");
} finally {
  database.client.close();
}
