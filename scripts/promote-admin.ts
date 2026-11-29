// Mehmet Mert Seyhan, 2300007247
import { eq } from "drizzle-orm";
import { z } from "zod";
import { createDb, migrate } from "../src/db.ts";
import { users } from "../src/schema.ts";
import { getConfig } from "../src/config.ts";

/** Operator-only command: promotes an existing account, preserving its password. */
export async function promoteAdmin(
  email: string | undefined,
  databaseUrl = getConfig().databaseUrl,
  authToken = getConfig().databaseAuthToken,
) {
  const parsed = z.email().safeParse(email);
  if (!parsed.success) throw new Error("ADMIN_EMAIL must be a valid registered email.");
  const database = createDb(databaseUrl, false, authToken);
  try {
    await migrate(database);
    const [user] = await database.db.update(users).set({ role: "admin" })
      .where(eq(users.email, parsed.data))
      .returning({ id: users.id, email: users.email, role: users.role });
    if (!user) throw new Error("Admin promotion failed: register this email first.");
    return user;
  } finally {
    database.client.close();
  }
}

if (import.meta.main) {
  try {
    const user = await promoteAdmin(getConfig().adminEmail);
    console.log(`Admin ready: ${user.email}. Log in again to receive an admin JWT.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    Deno.exitCode = 1;
  }
}
