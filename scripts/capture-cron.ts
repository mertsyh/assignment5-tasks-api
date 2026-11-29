// Mehmet Mert Seyhan, 2300007247
import { assertEquals } from "@std/assert";
import { createDb, migrate } from "../src/db.ts";
import { runPurgeJob } from "../src/purge.ts";
import { tasks, users } from "../src/schema.ts";

const file = await Deno.makeTempFile({ suffix: ".db" });
const database = createDb(`file:${file}`);
await migrate(database);
const [user] = await database.db.insert(users).values({
  email: "cron-proof@example.com",
  passwordHash: "unused-proof-hash",
}).returning();
const now = Math.floor(Date.now() / 1000);
const day = 86400;
await database.db.insert(tasks).values([
  { userId: user.id, title: "Old done", status: "done", completedAt: now - 31 * day },
  {
    userId: user.id,
    title: "Old archived done",
    status: "done",
    completedAt: now - 40 * day,
    deletedAt: now - day,
  },
  { userId: user.id, title: "Recently done", status: "done", completedAt: now - day },
  { userId: user.id, title: "Old todo", status: "todo", createdAt: now - 60 * day },
  { userId: user.id, title: "Legacy done, date unknown", status: "done" },
]);
const lines = [
  "Bonus 14: actual Deno.cron execution (temporary database)",
  "Proof schedule: * * * * *; production schedule remains 0 3 * * * (UTC).",
  `Registered: ${new Date().toISOString()}`,
  "Before: 5 tasks (2 eligible, 3 retained).",
];
const report = (line: string) => {
  lines.push(line);
  console.log(line);
};
const controller = new AbortController();
let finish!: () => void;
let fail!: (error: unknown) => void;
const completed = new Promise<void>((resolve, reject) => {
  finish = resolve;
  fail = reject;
});
const timeout = setTimeout(
  () => fail(new Error("Cron proof timed out waiting for a real tick")),
  75000,
);
console.log("Waiting for a real minute cron tick in an isolated temporary database...");
try {
  Deno.cron("purge proof", "* * * * *", { signal: controller.signal }, async () => {
    try {
      report(`Cron callback: ${new Date().toISOString()}`);
      assertEquals(await runPurgeJob(database, 30, { writeLog: report }), 2);
      report("Immediate repeat (direct call, not a second scheduled tick):");
      assertEquals(await runPurgeJob(database, 30, { writeLog: report }), 0);
      const retained = await database.db.select({ title: tasks.title }).from(tasks)
        .orderBy(tasks.id);
      assertEquals(retained.map((task) => task.title), [
        "Recently done",
        "Old todo",
        "Legacy done, date unknown",
      ]);
      report(`Retained: ${JSON.stringify(retained.map((task) => task.title))}`);
      const directory = new URL("../evidence/", import.meta.url);
      await Deno.mkdir(directory, { recursive: true });
      await Deno.writeTextFile(
        new URL("bonus14-cron.txt", directory),
        `${lines.join("\n")}\n`,
      );
      finish();
    } catch (error) {
      fail(error);
    }
  }).catch(fail);
  await completed;
} finally {
  clearTimeout(timeout);
  controller.abort();
  database.client.close();
}
