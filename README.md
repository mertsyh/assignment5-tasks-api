# Tasks API

Name: Mehmet Mert Seyhan\
Student number: 2300007247

This Deno project extends the course starter with authentication and private task
management. Implementation, explanations and debugging were developed with AI assistance.
The commands and verification results recorded below come from actual runs.

## Run it

    cp .env.example .env
    deno task dev        # API on http://localhost:8000
    deno task test       # all tests
    deno task check      # type-check

## Try it in a browser (given, not graded)

`ui/` is a small React page that calls your API (log in, add, advance and delete tasks).
Start the API first, then in a second terminal:

    deno task ui:install   # once
    deno task ui:dev       # UI on http://localhost:5173

The UI uses your routes exactly as described in the handout, so it starts to work as soon
as register, login and the task routes do.

## Design decisions (R8)

`users` stores an email and bcrypt password hash. `sessions` maps a random token to a user
and its expiry time. `tasks` references its owner and stores its title, status, priority
and creation time. Optional `courseCode` associates a task with a course; optional
`dueDate` stores a calendar date as `YYYY-MM-DD`. Omitted optional fields are `null`.
Creation timestamps come from SQLite defaults. Nullable `deletedAt` marks a soft-deleted
task using Unix seconds.

Protected routes obtain the owner from the authenticated session. Reading, updating and
deleting one task constrain the query by both task id and user id. Another user's task
therefore produces the same 404 as a missing task. Lists apply the same owner condition,
sort by id and return pagination metadata with a filtered total.

DELETE marks an active task as deleted. Normal lists, counts, reads and updates exclude
deleted rows. POST `/api/tasks/:id/restore` clears the marker only for the owner of a
deleted task; missing, active and other users' tasks return 404. Registration creates the
user and one welcome task in a single transaction.

POST and PUT share a Zod body schema. PUT requires a title; omitted status and priority
use their defaults, and omitted course code and due date become `null`. Errors share the
`{ error, issues }` shape.

## API with curl (R8)

One working `curl` command with its real output for every route.

## My own log (R8)

At least five real things that went wrong or surprised you, with the exact error message.

## Bonus 1: Migrations with Drizzle Kit

Drizzle Kit reads `src/schema.ts` through `drizzle.config.ts`. The first generated file,
`drizzle/0000_initial_schema.sql`, describes the users, sessions and tasks tables,
including the optional course code. A real second change added nullable
`dueDate: text("due_date")` to the task schema. Running the generator again produced
`drizzle/0001_add_task_due_date.sql`:

```sql
ALTER TABLE `tasks` ADD `due_date` text;
```

The generation commands used were:

```powershell
deno task db:generate --name=initial_schema
deno task db:generate --name=add_task_due_date
deno fmt drizzle/meta
```

`src/db.ts` now delegates to the libSQL Drizzle migrator instead of executing hand-written
table SQL. `src/main.ts` already calls this function before starting the API, so startup
applies pending files automatically. The migration directory is resolved relative to the
module, rather than the terminal's working directory. The Node-compatible URL helper used
for this path runs inside Deno; Node.js is not required.

Migrations can also be applied explicitly:

```powershell
deno task db:migrate
```

Actual output:

```text
Task db:migrate deno run -A scripts/migrate.ts
Database migrations applied.
```

For the transition from the starter database, the existing `course_code` update was
applied first. Before the initial generated migration was applied, its `CREATE
TABLE` and
`CREATE UNIQUE INDEX` statements were adjusted with `IF NOT EXISTS` so existing tables and
records were retained. The second migration remains the generated `ALTER TABLE`. Drizzle
records applied files in `__drizzle_migrations`. The local database retained its 2 users,
1 session and 1 task, and now records 2 completed migrations.

Tests cover a fresh database, preserving records from the previous schema, running
migrations twice without repeating them, and due-date persistence and validation. After
this change, all 38 tests passed.

## Bonus 2: Soft delete, restore and a transaction

`drizzle/0002_add_task_soft_delete.sql` was generated after adding nullable
`deletedAt: integer("deleted_at")` to the Drizzle schema:

```sql
ALTER TABLE `tasks` ADD `deleted_at` integer;
```

DELETE updates `deletedAt` instead of removing the row. The active-task ownership
condition combines the task id, authenticated owner and `isNull(tasks.deletedAt)`. The
list and its total use the same active-row filter. Repeating DELETE or updating a deleted
task returns 404 without changing its stored metadata or deletion time.

POST `/api/tasks/:id/restore` requires a valid token and positive integer task id. It
selects only the caller's deleted task, sets `deletedAt` to `null` and returns the
restored task. Restoring retains its original id, title, status, priority, course code,
due date and creation timestamp.

Registration uses `database.db.transaction(async (tx) => ...)`. Both the user INSERT and
the welcome-task INSERT use `tx`. A duplicate email returns 409 and creates no additional
task. A successful new registration creates one task titled
`Welcome! Add your first study task`.

The rollback test creates a SQLite trigger in an isolated temporary database. The trigger
deliberately makes the second INSERT fail with
`SQLITE_CONSTRAINT_TRIGGER: forced welcome-task failure`. The API returns the common 500
error shape, and queries confirm that neither the user nor a task remains. After the
trigger is dropped, registering the same email succeeds. This verifies rollback and
recovery using a real database failure. The error log printed by this test is intentional;
the test itself passes.

Other tests verify the retained database row, hidden list and filtered totals, restore
with metadata intact, ownership, invalid ids and missing/invalid tokens. CRUD fixtures
archive their own registration welcome task before creating test data; task ids come from
API responses. Welcome-task creation is tested separately. The optional UI also preserves
course code, due date and priority when advancing a task's status.

The migration was applied to the local database without removing existing records. After
this bonus, all 47 tests passed, along with backend and UI type checking, lint and
formatting checks.
