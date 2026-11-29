// Mehmet Mert Seyhan, 2300007247
import { eq } from "drizzle-orm";
import { hashPassword } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";
import { tasks, users } from "../src/schema.ts";
import { getConfig } from "../src/config.ts";

export const demoEmails = ["demo1@example.com", "demo2@example.com"] as const;
export const demoPassword = "DemoStudy123!";

export async function seed(
  databaseUrl = getConfig().databaseUrl,
  appEnv: string = getConfig().appEnv,
  authToken = getConfig().databaseAuthToken,
) {
  // Check before opening the database or applying any migrations.
  if (appEnv?.trim().toLowerCase() === "production") {
    throw new Error("Seed refused: APP_ENV is production.");
  }

  const database = createDb(databaseUrl, false, authToken);
  try {
    await migrate(database);
    const passwordHashes = await Promise.all(
      demoEmails.map(() => hashPassword(demoPassword)),
    );
    return await database.db.transaction(async (tx) => {
      let usersCreated = 0;
      let tasksCreated = 0;
      const statuses = ["todo", "in-progress", "done"] as const;
      const priorities = ["low", "medium", "high"] as const;
      const titles = [
        "Read API design notes",
        "Practice SQL joins",
        "Review authentication flow",
        "Write validation examples",
        "Plan the study week",
        "Review transaction rollback",
        "Compare query plans",
        "Check pagination results",
        "Prepare course summary",
        "Review completed exercises",
      ];

      for (const [index, email] of demoEmails.entries()) {
        const inserted = await tx.insert(users).values({
          email,
          passwordHash: passwordHashes[index],
        }).onConflictDoNothing({ target: users.email }).returning({ id: users.id });
        usersCreated += inserted.length;
        const [user] = await tx.select({ id: users.id }).from(users)
          .where(eq(users.email, email));
        // Include archived tasks: rerunning must not replace a user's deleted work.
        const existing = await tx.select({ id: tasks.id }).from(tasks)
          .where(eq(tasks.userId, user.id)).limit(1);
        if (existing.length > 0) continue;

        await tx.insert(tasks).values(titles.map((title, taskIndex) => ({
          userId: user.id,
          title,
          status: statuses[(taskIndex + index) % statuses.length],
          completedAt: statuses[(taskIndex + index) % statuses.length] === "done"
            ? Math.floor(Date.now() / 1000)
            : null,
          priority: priorities[taskIndex % priorities.length],
          courseCode: taskIndex % 2 === 0 ? "SEN0415" : null,
          dueDate: taskIndex % 2 === 0 ? "2030-12-01" : null,
        })));
        tasksCreated += titles.length;
      }
      return { usersCreated, tasksCreated };
    });
  } finally {
    database.client.close();
  }
}

if (import.meta.main) {
  try {
    const result = await seed();
    console.log(
      `Seed complete: ${result.usersCreated} users created, ${result.tasksCreated} tasks created.`,
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    Deno.exitCode = 1;
  }
}
