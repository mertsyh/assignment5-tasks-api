# Tasks API

- Name: Mehmet Mert Seyhan
- Student number: 2300007247

A study-task API built from the course starter with Deno, Hono, Drizzle and SQLite.

## Run it

Requires Deno 2. Run from the project folder:

```powershell
deno task dev
deno task check
deno lint
deno fmt --check
deno task test
```

Defaults: `http://localhost:8000` and `file:./tasks.db`. Configuration comes from process
environment variables validated by `src/config.ts`; `.env` is not loaded automatically.
`deno task test` loads `.env.test`. Pending migrations run at startup.

Optional UI, in a second terminal:

```powershell
deno task ui:install
deno task ui:dev
```

The UI runs at `http://localhost:5173` and forwards API requests to port 8000.

## Design decisions (R8)

| Table      | Purpose                                                                |
| ---------- | ---------------------------------------------------------------------- |
| `users`    | Email and bcrypt password hash                                         |
| `sessions` | Legacy session records, retained; JWT authentication does not use them |
| `tasks`    | Owner, title, status, priority, dates and optional course code         |

SQLite stores data in one file. Drizzle builds parameterized queries. `courseCode` groups
study tasks by course; `dueDate` stores a deadline as `YYYY-MM-DD`. Optional fields
default to `null`. SQLite sets creation times. Timestamps use Unix seconds.

Login returns a signed JWT valid for one hour. The token determines the task owner.
Queries check ownership, and another user's task returns 404. Lists use a stable id order
and return `{ items, page, limit, total }`. Soft-deleted tasks are excluded from normal
reads and counts.

Zod validates bodies, pagination and task ids. POST and PUT share a schema: title is
required, status defaults to `todo`, and priority defaults to `medium`. PUT resets omitted
course code and due date to `null`. Errors use `{ error, issues }`; 404 and 500 also
include `requestId`. Every response has an `x-request-id` header.

## API with curl (R8)

These are actual curl responses from a temporary database. The recording leaves `tasks.db`
unchanged and closes its temporary server afterward.

```powershell
deno task demo:api
$BASE = "http://localhost:8000"
```

JSON request files and the full recording are in [evidence/api/](evidence/api/). Use the
token returned by login for authenticated requests. Recorded ids and dates can differ from
a normal local run.

### Health

```powershell
curl.exe -sS -X GET "$BASE/health"
```

```text
HTTP 200
{"ok":true}
```

### Register

```powershell
curl.exe -sS -X POST "$BASE/auth/register" -H "content-type: application/json" --data-binary "@evidence/api/credentials.json"
```

```text
HTTP 201
{"id":1,"email":"curl-demo@example.com"}
```

### Login

```powershell
curl.exe -sS -X POST "$BASE/auth/login" -H "content-type: application/json" --data-binary "@evidence/api/credentials.json"
```

```text
HTTP 200
{"token":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoidXNlciIsInN1YiI6IjEiLCJpYXQiOjE3OTU5NjQ2MzgsImV4cCI6MTc5NTk2ODIzOCwianRpIjoiM2Q3ZTE5Y2UtZmYzYy00MjNhLTlhYWEtY2Y1ZWNlNjY0YjhmIn0.af3sJDsitz4qQFNhkTyOttscQhpeTXA3Aq4spgJyOLg"}
```

Use the returned token as `$TOKEN` in the following requests.

### Create a task

```powershell
curl.exe -sS -X POST "$BASE/api/tasks" -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" --data-binary "@evidence/api/create-task.json"
```

```text
HTTP 201
{"id":2,"userId":1,"title":"Read SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"attachment":null,"completedAt":null,"status":"in-progress","priority":"high","createdAt":1795964638}
```

### List tasks with pagination and a filter

```powershell
curl.exe -sS -X GET "$BASE/api/tasks?page=1&limit=2&status=in-progress" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 200
{"items":[{"id":2,"userId":1,"title":"Read SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"attachment":null,"completedAt":null,"status":"in-progress","priority":"high","createdAt":1795964638}],"page":1,"limit":2,"total":1}
```

### Read one task

```powershell
curl.exe -sS -X GET "$BASE/api/tasks/2" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 200
{"id":2,"userId":1,"title":"Read SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"attachment":null,"completedAt":null,"status":"in-progress","priority":"high","createdAt":1795964638}
```

### Update a task

```powershell
curl.exe -sS -X PUT "$BASE/api/tasks/2" -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" --data-binary "@evidence/api/update-task.json"
```

```text
HTTP 200
{"id":2,"userId":1,"title":"Finish SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"attachment":null,"completedAt":1795964638,"status":"done","priority":"high","createdAt":1795964638}
```

### Task summary

```powershell
curl.exe -sS -X GET "$BASE/api/me/summary" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 200
{"todo":1,"in-progress":0,"done":1}
```

### Soft delete a task

```powershell
curl.exe -sS -X DELETE "$BASE/api/tasks/2" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 200
{"ok":true}
```

### Read after deleting

```powershell
curl.exe -sS -X GET "$BASE/api/tasks/2" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 404
{"error":"task not found","issues":[],"requestId":"a8015b45-f893-4899-83c2-05f3961c8403"}
```

### Restore a task

```powershell
curl.exe -sS -X POST "$BASE/api/tasks/2/restore" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 200
{"id":2,"userId":1,"title":"Finish SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"attachment":null,"completedAt":1795964638,"status":"done","priority":"high","createdAt":1795964638}
```

## My own log (R8)

1. Temporary database cleanup failed with
   `Dosya başka bir işlem tarafından kullanıldığından bu işlem dosyaya erişemiyor. (os error 32)`.
   The client is still closed, but immediate `Deno.remove(...)` was removed from the test.
2. VS Code showed `Import "drizzle-orm/libsql" not a dependency`. Explicit `deno.config`,
   scoped Deno support and installed UI dependencies fixed the editor errors.
3. The supplied UI failed lint:

   ```text
   error[jsx-button-has-type]: `button` elements must have a `type` attribute
   ```

   Add now uses `type="submit"`; the other buttons use `type="button"`.
4. Three list tests failed with `AssertionError: Values are not equal.`: actual status
   404, expected 200. GET `/api/tasks` was missing from the saved file. Adding the route
   and pagination query fixed the tests.
5. PowerShell showed `Security Warning: Script Execution Risk` for `Invoke-WebRequest`.
   Adding `-UseBasicParsing` allowed reading the JSON response. The curl examples use JSON
   files to avoid quoting problems.
6. Repeated registration returned `{"error":"email already registered","issues":[]}`. This
   was the expected 409 response. A different email returned 201.

## Bonus 1: Migrations with Drizzle Kit

`drizzle.config.ts` reads the table definitions from `src/schema.ts`. The generated files
include:

- `0000_initial_schema.sql`: initial tables.
- `0001_add_task_due_date.sql`: nullable task deadline.

```sql
ALTER TABLE `tasks` ADD `due_date` text;
```

Generation commands used:

```powershell
deno task db:generate --name=initial_schema
deno task db:generate --name=add_task_due_date
deno fmt drizzle/meta
```

`src/db.ts` uses Drizzle's migrator. Applied files are tracked in `__drizzle_migrations`,
so startup does not repeat them. Migration paths are relative to the module. The
`node:url` helper runs inside Deno.

```powershell
deno task db:migrate
```

Recorded output:

```text
Task db:migrate deno run -A scripts/migrate.ts
Database migrations applied.
```

Before switching, the old local database was updated with `course_code`. The initial
migration's CREATE statements use `IF NOT EXISTS` to keep existing tables. Tests cover
fresh databases, repeated migration and preservation of records.

## Bonus 2: Soft delete, restore and a transaction

`0002_add_task_soft_delete.sql` adds the deletion marker:

```sql
ALTER TABLE `tasks` ADD `deleted_at` integer;
```

DELETE sets `deletedAt`. Lists, counts, reads and updates exclude marked rows. POST
`/api/tasks/:id/restore` clears the marker only for the owner of a deleted task. An
active, missing or other user's task returns 404. Restoring keeps the task's metadata.

Registration creates the user and one welcome task in the same transaction. Both inserts
use `tx`. Duplicate emails return 409 without adding a task.

The rollback test uses a SQLite trigger to fail the second insert with
`SQLITE_CONSTRAINT_TRIGGER: forced welcome-task failure`. The response is 500, with no
user or task left behind. Removing the trigger allows registration to succeed. Request
logging records a sanitized 500 entry without exposing the underlying SQL or parameters.

Tests also cover retained rows, restore, ownership, pagination and invalid tokens. CRUD
fixtures archive their welcome task first and use task ids returned by the API.

## Bonus 3: Joins and the N+1 problem

GET `/api/me/summary` counts the caller's active tasks by status. Missing statuses return
zero. The API uses one GROUP BY query.

Three approaches are compared in a temporary database:

```powershell
deno task demo:summary --save
```

| Active own tasks | Per-status queries | N+1 queries | GROUP BY queries |
| ---------------- | ------------------ | ----------- | ---------------- |
| 3                | 4                  | 4           | 1                |
| 12               | 4                  | 13          | 1                |

All three returned this result for 12 active tasks:

```json
{ "todo": 4, "in-progress": 4, "done": 4 }
```

Per-status counting stays at four queries because there are three statuses. The N+1
version loads ids, then queries each task separately, so it grows as `1 + N`. GROUP BY
counts in SQLite and returns at most three rows in one summary query. Setup and
session-authentication queries are excluded from the comparison.

Recorded SQL for the per-status approach:

```text
select "status" from "tasks" where ("tasks"."user_id" = ? and "tasks"."deleted_at" is null)
params: [1]
select count(*) from "tasks" where (("tasks"."user_id" = ? and "tasks"."deleted_at" is null) and "tasks"."status" = ?)
params: [1,"todo"]
```

The N+1 approach repeats the second query for each id:

```text
select "id" from "tasks" where ("tasks"."user_id" = ? and "tasks"."deleted_at" is null)
params: [1]
select "status" from "tasks" where (("tasks"."user_id" = ? and "tasks"."deleted_at" is null) and "tasks"."id" = ?)
params: [1,1]
```

The grouped query:

```text
select "status", count(*) from "tasks" where ("tasks"."user_id" = ? and "tasks"."deleted_at" is null) group by "tasks"."status"
params: [1]
```

Full SQL and parameters: [evidence/bonus3-summary.txt](evidence/bonus3-summary.txt). Tests
cover counts, empty results, the welcome task, ownership, delete/restore changes and query
counts at different data sizes.

## Bonus 4: Indexes and EXPLAIN

`src/schema.ts` defines `idx_tasks_user_status` on `(user_id, status)`. Drizzle Kit
generated `0003_add_task_user_status_index.sql`:

```sql
CREATE INDEX `idx_tasks_user_status` ON `tasks` (`user_id`,`status`);
```

```powershell
deno task db:generate --name=add_task_user_status_index
deno fmt drizzle/meta
deno task db:migrate
deno task demo:indexes --save
```

The benchmark creates a temporary database with 20 users and 20,000 tasks in batches of
100. Ids, timestamps and status distribution are fixed. Only this temporary database has
its index dropped for the comparison. Local migration preserved all records in `tasks.db`
(2 users, 1 session, 1 task); applying it again made no changes.

The handout query uses parameters `[2, "done"]`:

```sql
EXPLAIN QUERY PLAN SELECT * FROM tasks WHERE user_id = ? AND status = ?;
```

Actual plans, also observed for the API list query:

```text
before: SCAN tasks
after: SEARCH tasks USING INDEX idx_tasks_user_status (user_id=? AND status=?)
```

Recorded on Deno 2.9.7, Windows x86_64. Each query has 20 warmups followed by 100
executions per phase, timed with `performance.now()`:

| Query                                       | Rows | Before median | After median |
| ------------------------------------------- | ---- | ------------- | ------------ |
| Handout: user 2, status done                | 333  | 2.9960 ms     | 2.3302 ms    |
| API: active tasks, same filter, page 2 / 20 | 20   | 0.2775 ms     | 0.1797 ms    |

The API query also checks `deleted_at IS NULL`, orders by id, and uses LIMIT/OFFSET. Both
comparisons verify identical full rows before and after. Timings include the database
client and returned rows; setup and authentication are excluded. The no-index phase runs
first, so cache and runtime effects can influence timings.

The index lets SQLite find matching owner/status entries without scanning the whole table.
It costs extra storage and maintenance on inserts, deletes and changes to indexed columns.
Tests check index column order, plan changes, ownership, soft-delete filtering and
pagination without requiring a particular speedup.

Full SQL, parameters, timings, raw samples and result hashes:
[evidence/bonus4-indexes.txt](evidence/bonus4-indexes.txt).

## Bonus 5: Seed data

```powershell
deno task seed
```

`scripts/seed.ts` uses the same `DATABASE_URL` as the app (default `file:./tasks.db`) and
applies pending migrations. A fresh database gets two demo users and ten tasks per user,
with different statuses, priorities and optional course metadata. Passwords use the app's
bcrypt helper. User and task inserts run in one transaction.

Log in through the UI or POST `/auth/login` using either `demo1@example.com` or
`demo2@example.com`, with password `DemoStudy123!`.

Existing users are kept with `onConflictDoNothing()`, including their password hashes. A
demo user with any tasks, including soft-deleted tasks, gets no additional tasks. An
existing demo account keeps its old password. Other users' records are untouched.
`APP_ENV=production` refuses the command before opening or migrating the database.

Actual output from two runs against the same temporary database:

```text
Seed complete: 2 users created, 20 tasks created.
Seed complete: 0 users created, 0 tasks created.
```

Production check: `Seed refused: APP_ENV is production.` with exit code 1 and no database
file created. Full output: [evidence/bonus5-seed.txt](evidence/bonus5-seed.txt).

Tests cover demo login, task ownership, repeat runs, existing records, archived tasks,
empty demo accounts and production refusal. Verification uses temporary databases.

## Bonus 7: JWT instead of sessions

Login signs a JWT using `jose` and HS256. The subject (`sub`) is the user id; tokens
expire after one hour. Authentication verifies the signature and required `sub`, `exp` and
`iat` claims without querying SQLite. Only positive integer user ids are accepted.

`JWT_SECRET` comes from the environment, with `dev-secret` as the development fallback.
Production refuses the fallback and secrets shorter than 32 bytes before opening the
database. Use a random secret in production and share it only with trusted API servers.

JWT avoids the session lookup and works across servers sharing the secret. Unlike a stored
session, an issued token cannot be revoked by deleting a database row; it remains valid
until expiry. Signing protects the contents from changes; it does not hide them. The
legacy sessions table and its records are preserved, but old session tokens are no longer
accepted. Log in again after this change.

Tests cover tampering, expiry, another signing secret, malformed tokens, invalid subjects,
missing claims, production secrets and rejection of legacy session tokens. A query-count
test verifies that an authenticated task list executes only its list and count queries.
Real curl responses above were refreshed with JWT authentication.

```powershell
deno test -A --unstable-kv tests/jwt_test.ts
```

## Bonus 8: OpenAPI and a docs page

`src/openapi.ts` defines request and response schemas with `@hono/zod-openapi`.
`OpenAPIHono` registers the routes with `app.openapi()`. The same request schemas generate
the document and validate bodies, query strings and task ids. Handlers read the validated
values with `c.req.valid()`. Validation errors keep `{ error, issues }`.

With the API running:

1. Open `http://localhost:8000/docs` for Swagger UI.
2. Use POST `/auth/login` with an existing account (or register a new email first).
3. Copy the returned token into **Authorize** without the `Bearer` prefix.
4. Use **Try it out** on GET `/api/tasks` or POST `/api/tasks`.

The UI loads `http://localhost:8000/openapi.json`. Protected operations declare the Bearer
JWT security scheme. All routes are listed, including summary and restore. Applicable 400,
401, 404, 409 and 500 responses are documented alongside successes. Swagger UI assets load
from a CDN and require internet access.

```powershell
deno test -A --unstable-kv tests/openapi_test.ts
deno task demo:docs
```

Actual HTTP checks returned `/docs` 200, `/openapi.json` 200, login 200 and task
creation 201. Empty titles returned 400, missing authentication 401, and a missing
task 404. These checks use a temporary database; they do not automate the screen. Full
output: [evidence/bonus8-docs.txt](evidence/bonus8-docs.txt). Generated document:
[evidence/bonus8-openapi.json](evidence/bonus8-openapi.json).

## Bonus 9: Roles (RBAC)

`0004_add_user_role.sql` adds `users.role`, defaulting to `user`. Login reads the stored
role and signs it into the JWT. Authentication validates the role claim and stores it
alongside `userId`. `requireRole("admin")` protects GET `/api/admin/users`.

Register the intended admin account first, then promote it with an operator command:

```powershell
$env:ADMIN_EMAIL = "demo1@example.com"
deno task admin:promote
Remove-Item Env:ADMIN_EMAIL
```

The command uses the app's `DATABASE_URL` and requires an existing email. It preserves the
password, tasks and other users; running it twice is safe. The example email must already
exist (for example, after `deno task seed`). Registration always creates normal users,
even if the request includes `role: "admin"`.

Log in again after promotion and paste the new JWT into Swagger UI's **Authorize**. Tokens
issued before roles were added are rejected. Roles in already-issued tokens remain valid
until their one-hour expiry, so a role change requires a new login to appear in a token.

401 means authentication is missing or invalid. 403 means the JWT is valid but its role is
not allowed. Admins can list user ids, emails, roles and creation times; password hashes
are excluded. Task ownership rules still apply to admins.

Actual curl responses from a temporary database:

```powershell
curl.exe -sS "$BASE/api/admin/users"
# HTTP 401: {"error":"unauthorized","issues":[]}
curl.exe -sS "$BASE/api/admin/users" -H "Authorization: Bearer $USER_TOKEN"
# HTTP 403: {"error":"forbidden","issues":[]}
curl.exe -sS "$BASE/api/admin/users" -H "Authorization: Bearer $ADMIN_TOKEN"
```

```text
HTTP 200
{"items":[{"id":1,"email":"admin-proof@example.com","role":"admin","createdAt":1795959727},{"id":2,"email":"user-proof@example.com","role":"user","createdAt":1795959727}]}
```

```powershell
deno test -A --unstable-kv tests/rbac_test.ts
deno task demo:rbac
```

Full output: [evidence/bonus9-rbac.txt](evidence/bonus9-rbac.txt). Tests cover
401/403/200, registration privilege escalation, invalid or edited roles, safe repeated
promotion, password exclusion and ownership. Local migration preserved all existing
records (4 users, 2 sessions, 21 tasks) and assigned `user` to existing accounts.

## Bonus 10: Logging and request ids

`src/logging.ts` runs before all routes. It creates a server-generated UUID, adds
`x-request-id` to every response and writes one JSON line after the handler finishes. The
line contains `requestId`, `method`, `path`, `status` and elapsed `ms`. Handled exceptions
still produce one line; 500 entries add `error: "internal_server_error"`. All 404 and 500
bodies carry the same id as their response header and request log. OpenAPI documents the
header and traced error schema.

Only these fields are logged. Request/response bodies, headers, cookies, queries and raw
exception details are excluded. `path` uses the registered route template, such as
`/api/tasks/:id`; unknown paths use `/<unmatched>`. This also keeps secrets placed in URL
path segments out of the logs. Incoming request ids are replaced by a new UUID.

Actual log excerpt from `deno task demo:logs`:

```jsonl
{"requestId":"0e631e83-7dac-4caa-8391-e8702eddd6df","method":"GET","path":"/health","status":200,"ms":1}
{"requestId":"8347bf12-b79d-4b00-94d4-7980db744b17","method":"GET","path":"/api/tasks/:id","status":404,"ms":1}
{"requestId":"d3efd4fc-a142-470e-b440-ad2f1b11fa93","method":"POST","path":"/auth/register","status":500,"ms":50,"error":"internal_server_error"}
```

The 500 was forced by a SQLite trigger in a temporary database; registration rolled back.
Its response included `x-request-id: d3efd4fc-a142-470e-b440-ad2f1b11fa93`:

```json
{
  "error": "internal server error",
  "issues": [],
  "requestId": "d3efd4fc-a142-470e-b440-ad2f1b11fa93"
}
```

Tests check one log per request, headers on successes and failures, matching ids in
404/500 bodies and 20 concurrent requests with distinct ids. Privacy checks search
captured lines for actual passwords, stored bcrypt hashes, JWTs, signing secrets, cookies
and sensitive values deliberately placed in queries, paths and exceptions.

```powershell
deno test -A --unstable-kv tests/logging_test.ts
deno task demo:logs
```

Full logs: [evidence/bonus10-logs.jsonl](evidence/bonus10-logs.jsonl). HTTP checks:
[evidence/bonus10-requests.txt](evidence/bonus10-requests.txt).

## Bonus 11: Health, readiness and configuration

GET `/healthz` returns 200 `{ "ok": true }` without touching SQLite. GET `/readyz`
executes `SELECT 1` on every request and returns 200 `{ "ready": true }` or 503
`{ "ready": false }`. Readiness responses use `Cache-Control: no-store`. Both routes are
public and documented in OpenAPI; `/health` remains available.

`src/config.ts` reads environment settings once per process, validates them with Zod and
returns one frozen configuration object. The server, JWT helpers and operator scripts use
it instead of reading environment variables independently.

| Setting               | Default / validation                                             |
| --------------------- | ---------------------------------------------------------------- |
| `PORT`                | 8000; integer from 1 to 65535                                    |
| `DATABASE_URL`        | `file:./tasks.db`; SQLite `file:` URL or remote `libsql://` host |
| `DATABASE_AUTH_TOKEN` | Required for a remote libSQL database; omitted locally           |
| `APP_ENV`             | `development`; accepts `development`, `test`, `production`       |
| `JWT_SECRET`          | `dev-secret` for development; non-empty                          |
| `ADMIN_EMAIL`         | Optional; valid email when supplied                              |
| `UPLOAD_DIR`          | `./uploads`; non-empty path without control characters           |
| `KV_PATH`             | `./.cache/tasks-cache.sqlite3`; non-empty KV file path           |

Production requires an explicit non-default JWT secret of at least 32 bytes. Missing,
empty or short production secrets stop startup before the database is opened. Invalid
ports, database URLs and environment names also stop startup. Error messages name the
invalid fields without printing their values.

```powershell
deno task start:test
# deno run -A --unstable-cron --unstable-kv --env-file=.env.test src/main.ts (port 8001)
deno task start:prod
# deno run -A --unstable-cron --unstable-kv --env-file=.env.production src/main.ts
```

`.env.test` contains public test settings; automated tests still use temporary database
files. `.env.production` is ignored by Git. For a fresh checkout, copy
`.env.production.example` to `.env.production` and replace the empty `JWT_SECRET` with a
random value of at least 32 bytes. Process environment variables take precedence over
env-file values. Do not commit the real production file.

Actual curl output from a temporary database:

```powershell
curl.exe -sS "$BASE/healthz"
# HTTP 200: {"ok":true}
curl.exe -sS "$BASE/readyz"
# HTTP 200: {"ready":true}
```

After closing that database client, `/readyz` returned HTTP 503 `{"ready":false}`;
`/healthz` continued to return HTTP 200 `{"ok":true}`. Starting with an invalid port or
the default production secret exited with code 1 and created no database file.

```powershell
deno test -A --unstable-kv --env-file=.env.test tests/config_test.ts tests/readiness_test.ts
deno task demo:health
```

Full HTTP and startup output: [evidence/bonus11-health.txt](evidence/bonus11-health.txt).
Tests also verify a fresh readiness query each time and request ids on failure responses.
JWT production-secret coverage now lives in `tests/config_test.ts`.

## Bonus 12: File upload

`0005_add_task_attachment.sql` adds nullable `tasks.attachment`. POST
`/api/tasks/:id/attachment` reads multipart form data with `c.req.parseBody()` and
requires a `file` field. A missing or non-file value returns 400; more than 1,000,000
bytes returns 413; a declared MIME type other than `image/png` or `image/jpeg` returns
415. Successful uploads return the updated task with HTTP 200.

Files are stored under `UPLOAD_DIR` (default `./uploads`) using a UUID and an extension
chosen from the allowed MIME type. The original filename is never used. The uploads folder
is excluded from Git. Stored names are checked before filesystem access.

GET `/api/tasks/:id/attachment` returns the bytes with `image/png` or `image/jpeg`,
`X-Content-Type-Options: nosniff` and `Cache-Control: no-store`. Both routes require an
active task owned by the caller, including for admins. Missing tasks, attachments or
stored files return 404 with a request id.

Uploading again replaces the attachment. Database updates use a transaction; a failed
update removes the new file and preserves the old attachment. Old-file cleanup follows
successful replacement. PUT keeps the attachment. Soft delete hides it, and restoring the
task makes it available again.

Actual curl recording from a temporary database and upload directory:

```powershell
curl.exe -sS -X POST "$BASE/api/tasks/1/attachment" -H "Authorization: Bearer $TOKEN" -F "file=@evidence/attachments/sample.png;type=image/png"
```

```text
HTTP 200
{"id":1,"userId":1,"title":"Upload proof","courseCode":null,"dueDate":null,"deletedAt":null,"attachment":"26572c34-9fc5-4dc7-8abd-654bbdc7bc77.png","completedAt":null,"status":"todo","priority":"medium","createdAt":1795964638}
```

```powershell
curl.exe -sS "$BASE/api/tasks/1/attachment" -H "Authorization: Bearer $TOKEN" -o downloaded-attachment.png
```

The download returned HTTP 200, `content-type: image/png`, and 68 bytes identical to the
input. SHA-256: `7e31c59443e538792ec8cc6f51b49cf660c73c9cc3421cd6dbbbc9ea8b29a589`. Use
the id of your own task when repeating these commands locally. Swagger UI also provides a
file picker for the multipart upload.

```powershell
deno test -A --unstable-kv --env-file=.env.test tests/attachments_test.ts
deno task demo:attachments
```

Full output: [evidence/bonus12-attachments.txt](evidence/bonus12-attachments.txt). Eleven
tests cover PNG/JPEG round trips, size boundaries, 400/413/415, authentication, ownership,
replacement, missing files, rollback cleanup, storage failure, unsafe stored paths and
delete/restore. Local migration preserved all existing records.

## Bonus 13: WebSocket live updates

GET `/ws?token=...` verifies the JWT before `Deno.upgradeWebSocket()`. Missing, invalid,
expired and wrongly signed tokens return 401. A valid token without a WebSocket handshake
returns 400. Successful upgrades return 101. The query token is not logged.

`src/websocket.ts` keeps a `Map<number, Set<WebSocket>>`: a user id maps to all of that
user's open connections. Open adds a connection; close/error removes it. Connections close
with code 1008 when their JWT expires. Log in again and reconnect afterward.

After a successful task write, only the owner's sockets receive `{ type, task }`. Types
are `created`, `updated`, `deleted` and `restored`; attachment uploads also send
`updated`. Deleted events contain the retained task with `deletedAt` set. Failed
validation, failed writes and ownership violations send no task event. Disconnected
clients do not turn a committed write into an HTTP failure.

Run the small client demonstration:

```powershell
deno task demo:websocket
```

The recording uses a temporary database and three real WebSocket clients. A and B belong
to user 1 and maintain separate active-task lists. Both observed create, update, delete
and restore in order: their task ids changed from `[]` to `[1]`, then to `[]` on deletion
and back to `[1]` on restore. C belongs to user 2 and received only its own new task.
Actual output:

```text
Client A: 4 events; client B: 4 events; client C: 1 own event.
After disconnect: 0 owner connections, 0 other-user connections.
```

Full events and handshake logs:
[evidence/bonus13-websocket.txt](evidence/bonus13-websocket.txt). The client is in
`scripts/websocket-client.ts`. This demonstration uses network clients; no screen capture
or browser automation is involved.

Connections live in one API process, and events are not replayed. After reconnecting,
reload the task list with GET `/api/tasks`. OpenAPI describes the handshake; Swagger UI
does not act as a WebSocket client.

```powershell
deno test -A --unstable-kv --env-file=.env.test tests/websocket_test.ts
```

Six integration tests cover token failures, two-owner connections, isolation, successful
and failed writes, attachment events, disconnect/reconnect and JWT expiry. Request logging
keeps the original Deno 101 response intact so that the upgrade still succeeds.

## Bonus 14: A background job with Deno.cron

`0006_add_task_completion_time.sql` adds nullable `completedAt` (Unix seconds). The API
sets it when a task becomes `done`, preserves it when editing an already completed task,
and clears it when the task is reopened. Clients cannot choose this timestamp. Soft delete
and restore preserve it. Existing tasks keep `null` because their actual completion time
is unknown; they are not purged based on an invented date.

`purgeOldDone(database, days)` in `src/purge.ts` permanently removes rows where status is
`done` and `completedAt` is strictly older than the cutoff. It uses completion time, not
creation time. Exactly 30 days old is retained until it becomes older. Unknown completion
dates and other statuses are retained. The cleanup includes soft-deleted completed tasks;
purged tasks cannot be restored.

`main.ts` registers the job with `0 3 * * *`: daily at 03:00 UTC while the process is
running. The dev/start commands include `--unstable-cron`. Deno's scheduler uses UTC and
requires this flag. [Deno cron documentation](https://docs.deno.com/api/deno/cloud/).

Each run logs `{ "job": "purge", "removed": count }`. Attachment cleanup and owner-only
WebSocket deletion events follow successful row deletion. A failed delete keeps both rows
and files. File cleanup failures are logged without paths or raw error details. The job
uses an abort signal to stop when the server finishes.

```powershell
deno test -A --unstable-kv --env-file=.env.test tests/purge_test.ts
deno task demo:cron
```

The demo waits for a real `* * * * *` tick in a temporary database; it does not change the
production schedule or open `tasks.db`. The recorded callback ran at
`2026-11-29T15:01:00.009Z`, removing two eligible tasks. An immediate direct repeat
removed zero; that second call was not another scheduled tick.

```jsonl
{"job":"purge","removed":2}
{"job":"purge","removed":0}
```

Recent completion, an old todo task and a completed task with an unknown date remained.
Full registration time, callback time and output:
[evidence/bonus14-cron.txt](evidence/bonus14-cron.txt).

Six tests cover cutoff boundaries, idempotence, old/recent/unknown completion dates,
validation of day limits, database failure, attachment cleanup, API completion tracking
and owner-only live deletion events. Migration preserved existing local records; the
cleanup demonstration used only temporary data.

## Bonus 15: Rate limit on login

`src/login-rate-limit.ts` stores failure counts by lower-case email. The one-minute window
starts with the first failed login. Five failures return 401; later attempts return 429
with `Retry-After` in whole seconds, even if the supplied password is now correct. Blocked
requests skip the user query and password check and do not extend the window. A successful
login clears earlier failures; expired windows start again.

Checks for the same email run in sequence so concurrent requests cannot all pass the limit
before bcrypt finishes. Other emails use independent counters. Unknown emails are limited
too. Invalid request bodies return 400 without counting a password failure. Database
errors release the queue and do not count as wrong credentials. Expired entries are
cleaned up during later requests. OpenAPI documents 429 and `Retry-After`.

```powershell
deno test -A --unstable-kv --env-file=.env.test tests/login_rate_limit_test.ts
deno task demo:rate-limit
```

Actual curl output from a temporary database with a controlled clock:

```text
Wrong password 1: HTTP 401
Wrong password 2: HTTP 401
Wrong password 3: HTTP 401
Wrong password 4: HTTP 401
Wrong password 5: HTTP 401
Attempt 6, correct password: HTTP 429; Retry-After: 60
{"error":"too many login attempts","issues":[]}
```

The demo advances its clock by 59,001 ms: the correct password still receives 429 with
`Retry-After: 1`. Another 999 ms reaches the exact expiry and login returns 200. This
clock is injected for the demonstration; the normal app uses `Date.now()`. Full output:
[evidence/bonus15-rate-limit.txt](evidence/bonus15-rate-limit.txt).

Seven tests cover the threshold, correct-password blocking, successful reset, expiry,
email isolation/case variants, unknown emails, invalid bodies, concurrent attempts and
database errors. The blocked-request test also verifies zero database queries.

This limit is local to one API process and resets on restart. Several servers do not share
counters. It also does not stop attempts spread across many different emails; it is not a
global or IP-based limit.

## Bonus 16: A cache with Deno KV

`main.ts` opens Deno KV once, passes one `TaskCache` to the app and cron job, and closes
KV when the server finishes. Dev/start/test/check commands include `--unstable-kv`.
`KV_PATH` defaults to `./.cache/tasks-cache.sqlite3`; `.cache/` is excluded from Git.

GET `/api/tasks/:id` uses `["task", databaseUrl, userId, id]`. Both database and owner are
included, so their entries cannot collide. A hit returns the stored active task; a miss
runs the owner-filtered SQLite query and stores the row with `expireIn: 60_000`. Missing
rows are not cached. JWT authentication still runs before the cache lookup.

Entries also contain an expiry timestamp. Deno KV can physically delete TTL entries later
than the requested time, so the app checks the deadline before using a value.
[Deno KV documentation](https://docs.deno.com/api/deno/cloud/).

PUT, DELETE, restore, attachment upload and cron purge invalidate the owner's entry after
a successful write. An atomic revision check prevents a slow older read from refilling the
cache after invalidation. Revision keys contain metadata, not task data. Cache instances
do not reuse prior instances' rows. If KV fails, caching is disabled for that instance and
requests continue against SQLite.

```powershell
deno test -A --unstable-kv --env-file=.env.test tests/task_cache_test.ts
deno task demo:cache
```

Actual curl comparison using temporary SQLite and KV files:

| Read                        | HTTP | Task SELECT queries |
| --------------------------- | ---- | ------------------- |
| First read / miss           | 200  | 1                   |
| Second read / hit           | 200  | 0                   |
| After PUT                   | 200  | 1                   |
| Repeated updated read / hit | 200  | 0                   |
| Another user                | 404  | 1                   |
| At 60-second expiry         | 200  | 1                   |
| After DELETE                | 404  | 1                   |
| After restore               | 200  | 1                   |

The demo advances a controlled clock by 60,000 ms rather than waiting a real minute.
Counts include only Drizzle's task SELECT queries; KV operations and mutation queries are
excluded. Full responses: [evidence/bonus16-cache.txt](evidence/bonus16-cache.txt).

Eight tests cover hits, owner/database isolation, all invalidation paths, logical expiry,
an in-flight read racing with invalidation, restart isolation and SQLite fallback. Other
fixtures can omit the optional cache; these tests use a real isolated Deno KV store.
Direct SQL edits outside the API bypass invalidation and become visible after expiry.

## Bonus 17: Docker

Verified with Docker Desktop's Linux engine 29.9.3. The image built successfully, and
registration data survived removing and recreating the container with the same named
volume. Both containers ran as UID 1993.

The Dockerfile pins Deno 2.9.7 and uses the Debian image for the native libSQL module. It
installs locked dependencies with `deno ci --prod --skip-types` before copying `src/`.
Changing API code can reuse this dependency layer. The lockfile is frozen during caching
and startup. The final stage includes the Deno cache, runtime code and Drizzle migrations.
It leaves out tests, UI, evidence and development scripts. `.dockerignore` uses an
allowlist, so host databases, environment files, uploads and Windows `node_modules` are
not sent to Docker. The shared import map still includes Drizzle Kit and test assertions.
Moving those into a separate development configuration could make the image smaller.

The process runs as `deno`, rather than root. A new named volume inherits the image's
`/data` directory ownership. SQLite, uploads and KV all use paths inside `/data` and
survive container removal. The default production configuration requires a JWT secret from
the caller; none is baked into the image. Use the same secret after a restart if existing
JWTs should remain valid.

After installing and starting Docker Desktop with Linux containers:

```powershell
docker build -t tasks-api .
docker volume create tasksdata
$env:JWT_SECRET = [guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N")
docker run -d --rm --name tasks-api-demo -p 127.0.0.1:8000:8000 -v tasksdata:/data -e JWT_SECRET tasks-api
curl.exe -sS http://localhost:8000/readyz
curl.exe -sS -w "\nHTTP %{http_code}\n" -H "content-type: application/json" --data-binary "@evidence/api/credentials.json" http://localhost:8000/auth/register
docker stop tasks-api-demo
docker run -d --rm --name tasks-api-demo -p 127.0.0.1:8000:8000 -v tasksdata:/data -e JWT_SECRET tasks-api
curl.exe -sS http://localhost:8000/readyz
curl.exe -sS -w "\nHTTP %{http_code}\n" -H "content-type: application/json" --data-binary "@evidence/api/credentials.json" http://localhost:8000/auth/register
docker image inspect tasks-api --format '{{.Size}}'
docker exec tasks-api-demo id -u
docker stop tasks-api-demo
Remove-Item Env:JWT_SECRET
```

Wait for `/readyz` to return 200 before each registration. On an initially empty volume,
the expected registration statuses are 201 and then 409. These are expected results, not
captured output. Stopping the demo container keeps `tasksdata` for the next run. The image
size command prints local uncompressed bytes; it is not the registry's compressed download
size.

`deno task demo:docker` automates the same proof with real curl. It builds `tasks-api`,
creates a uniquely named temporary volume, waits for readiness, checks the non-root UID,
registers a user, removes the first container and repeats registration in a new one. It
expects 201 then 409. It records the image ID and size in `evidence/bonus17-docker.txt`
only after success, and removes its own containers and temporary volume. It uses a random
local port and does not touch `tasksdata` or the development database. The JWT secret
stays in the child process environment and is not printed in the evidence. The demo
requires Docker and curl; the normal test suite does not require Docker.

Actual output from `deno task demo:docker`:

```text
Docker server: 29.9.3
Image size (bytes): 399863986

Container 1: readyz HTTP 200; UID 1993
First registration:
HTTP 201
{"id":1,"email":"docker-proof@example.com"}
Stopped and removed first container; kept the named volume.

Container 2: readyz HTTP 200; UID 1993
Same registration in a new container:
HTTP 409
{"error":"email already registered","issues":[]}
```

The measured image size is about 381.3 MiB. Full output, including the image ID and
temporary volume name, is in [evidence/bonus17-docker.txt](evidence/bonus17-docker.txt).
The demo removed its two containers and temporary volume after the successful proof.

Runtime permissions:

| Flag                                       | Purpose                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------ |
| `--allow-net`                              | Listen for API/WebSocket connections and connect to the remote database. |
| `--allow-read`                             | Read migrations, modules and native module platform detection files.     |
| `--allow-write=/data`                      | Write SQLite, attachments and the KV database in the volume.             |
| `--allow-env`                              | Read application configuration and native package environment settings.  |
| `--allow-ffi=/deno-dir`                    | Load the cached native libSQL module.                                    |
| `--allow-sys`                              | Allow system information used by native package detection.               |
| `--unstable-cron`, `--unstable-kv`         | Enable the scheduled purge and Deno KV cache.                            |
| `--cached-only`, `--frozen`, `--no-prompt` | Use cached locked dependencies and fail instead of prompting.            |

No subprocess permission is granted to the API. File permissions also apply to the
non-root Linux user. Dependency layer ordering and copying the cache into the runtime
stage follow the
[official Deno Docker guide](https://docs.deno.com/runtime/reference/docker/).

## Bonus 18: Continuous integration

`.github/workflows/ci.yml` runs on pushes to every branch and on pull requests. It uses
Ubuntu and Deno 2.9.7, matching the local runtime and Docker image. After `deno ci`
installs locked dependencies, it runs these checks in order:

```text
deno fmt --check
deno lint
deno task check
deno task test
```

A failed step stops the job. The test task includes `--unstable-kv` and loads the tracked
public `.env.test`. Database fixtures use temporary files. CI does not need the
development database, `.env.production`, Docker or account secrets. The job has read-only
repository permission and a ten-minute timeout. Checkout does not keep Git credentials in
the working directory.

The same install and four check commands passed locally in a Linux container using
`denoland/deno:2.9.7`: 125 tests passed, zero failed. The project was mounted read-only;
dependencies and temporary databases stayed inside the disposable container. See
[evidence/bonus18-local-ci.txt](evidence/bonus18-local-ci.txt).

The first hosted
[green run](https://github.com/mertsyh/assignment5-tasks-api/actions/runs/46282634894)
completed successfully on `main` for commit `e32a20b`. Formatting, lint, type checks and
tests all passed. The run conclusion was verified through GitHub's API.

On the separate `ci-proof` branch, commit `c47dcbb` added a deliberately wrong assertion
in `tests/ci_proof_test.ts`: `assertEquals(1 + 1, 3)`. The hosted
[red run](https://github.com/mertsyh/assignment5-tasks-api/actions/runs/46283065002)
failed at the Test step, after formatting, lint and type checks succeeded. GitHub's API
confirmed the failed run and step. The same test locally reported
`AssertionError: Values are not equal`, with actual `2` and expected `3`.

Commit `5271677` corrected the expected value to `2`; all 126 tests passed locally. The
hosted
[recovery run](https://github.com/mertsyh/assignment5-tasks-api/actions/runs/46283413376)
then completed successfully on `ci-proof`. GitHub's API confirmed its successful
conclusion for that commit. This records the full green, red and green sequence. See
[evidence/bonus18-hosted-ci.txt](evidence/bonus18-hosted-ci.txt).

Commit and push steps are performed by the repository owner.

## Bonus 19: Deploy

The API is deployed using the instructor-accepted Docker alternative on Render, with Turso
configured for the remote database. Public URL:
[assignment5-tasks-api.onrender.com](https://assignment5-tasks-api.onrender.com/). Live
curl checks verified health, database readiness, registration, login and authenticated
task access. No restart or redeploy persistence test was performed on the hosted service.

`render.yaml` defines a Free Docker web service on `main`, with `/readyz` as its health
check and automatic deploys after CI passes. It sets port 8000, generates the production
JWT secret, and prompts for `DATABASE_URL` and `DATABASE_AUTH_TOKEN`. The database URL
must be `libsql://YOUR-DATABASE.turso.io`. The token is supplied separately to
`createClient({ url, authToken })`; it must not be committed or pasted into this README.
Local development still defaults to file-based SQLite. Existing migrations run at startup
for both local and remote databases.

The same Docker image is used locally and on Render. Its network permission now allows
outbound connections to the remote database as well as incoming API requests. The original
Bonus 17 image measurements above record the earlier local-only image.

Deployment setup:

1. Sign in to Turso, choose the Free plan and create a libSQL database for this project.
   Copy its `libsql://` URL and generate a database auth token.
2. Sign in to Render and create a Blueprint from this GitHub repository's `main` branch,
   using `render.yaml`. Check that the web service plan is Free.
3. Enter the database URL and token in the Blueprint's environment prompts. Render
   generates `JWT_SECRET`; do not replace it with the development secret.
4. Wait for the service to become live, then copy its public HTTPS URL.
5. Run the following command with that URL:

   ```powershell
   deno task demo:deploy https://assignment5-tasks-api.onrender.com
   ```

The demo uses real curl to check `/health` and `/readyz`, register a new random demo
account (201), reject the duplicate (409), log in (200) and read its tasks with the JWT
(200). It creates one demo account per run. Its generated password and JWT are not
printed. Only a successful run writes
[evidence/bonus19-deploy.txt](evidence/bonus19-deploy.txt).

Actual live results:

| Request                          | HTTP | Observed result                                    |
| -------------------------------- | ---- | -------------------------------------------------- |
| GET `/health`                    | 200  | `{"ok":true}`                                      |
| GET `/readyz`                    | 200  | `{"ready":true}`                                   |
| POST `/auth/register`            | 201  | Created demo user with ID 1.                       |
| Repeat POST `/auth/register`     | 409  | `{"error":"email already registered","issues":[]}` |
| POST `/auth/login`               | 200  | Returned a JWT, omitted from evidence.             |
| GET `/api/tasks` with Bearer JWT | 200  | One welcome task; `total: 1`.                      |

The generated demo email was `deploy-00fec16a-3d92-4136-bf25-bb68ed696d2f@example.com`.
The full evidence records the returned user and task JSON; it does not contain the
generated password or JWT.

Render's Free service loses local files on restart, redeploy or idle shutdown. User and
task rows are stored in Turso, but uploaded image bytes in `/data/uploads` will not be
persistent on this Free deployment. The database's attachment names can remain after the
files are lost, and those downloads then return 404. Deno KV is only a cache and can
safely start empty. Cron cleanup runs only while the API process is active; the Free
service can sleep after 15 idle minutes and is not an always-on scheduler. The local
Docker named-volume setup from Bonus 17 retains its files.

Sources: [Render Docker](https://render.com/docs/docker),
[Blueprint reference](https://render.com/docs/blueprint-spec),
[Free service limitations](https://render.com/docs/free),
[Turso libSQL client reference](https://docs.turso.tech/sdk/ts/reference).

## Bonus 20: Git repository

Repository:
[mertsyh/assignment5-tasks-api](https://github.com/mertsyh/assignment5-tasks-api). The
GitHub API confirmed that the repository is public and its default branch is `main`. The
instructor can read the code and history without a collaborator invitation. The repository
owner must submit this link through the channel announced for the course.

At verification, local and hosted `main` both pointed to `c31f776` and contained 22
commits. The history spans 25 and 29 November 2026. It records the initial API,
migrations, individual bonuses, Docker and the CI failure/fix separately. Examples:

| Commit                | Change                                                |
| --------------------- | ----------------------------------------------------- |
| `03186d3`             | Initial authentication, CRUD and tests, 25 November.  |
| `482b88a`             | Generated migrations and task due dates, 25 November. |
| `8c41ac5`             | Task summary and indexes, 29 November.                |
| `19d78f1`             | Docker with persistent storage, 29 November.          |
| `e32a20b`             | Automated CI checks, 29 November.                     |
| `c47dcbb` / `5271677` | Intentional failing test and its fix, 29 November.    |

The [commit history](https://github.com/mertsyh/assignment5-tasks-api/commits/main/) shows
the full sequence. Commit dates were not rewritten.

`.gitignore` excludes `.env`, private `.env.*` files, `*.db`, SQLite sidecar files,
`node_modules/`, `uploads/` and `.cache/`. Only `.env.example`, `.env.production.example`
and the public `.env.test` are tracked. The examples contain placeholders; `.env.test`
contains a local test secret, not a production credential. The tracked file list contains
no runtime database, uploads or installed dependencies.

After cloning:

```powershell
git clone https://github.com/mertsyh/assignment5-tasks-api.git
cd assignment5-tasks-api
deno task test
```

API tests need Deno 2; no separate Node installation, npm install, Docker, existing
database or private environment file is required. An internet connection is needed for the
first dependency download.

For a clean-copy check, `git archive HEAD` exported only the tracked files at `c31f776`.
The archive was extracted in a disposable Linux container with Deno 2.9.7 and a fresh
dependency cache. Running `deno task test` directly returned
`ok | 126 passed | 0 failed (16s)`. This checks the tracked source, rather than relying on
ignored local files. It is a local archive test, not a separate Git clone. Docker was used
to isolate this verification; it is not a project test dependency. See
[evidence/bonus20-repository.txt](evidence/bonus20-repository.txt).

## Verification

128 tests passed. Type checking, lint and formatting checks also passed.

The final check verified student identification in all 60 tracked source files, all 21
local README links, ignored runtime files and live `/health` and `/readyz` responses (both
200). Bonus 6 was intentionally skipped. Recorded results:
[evidence/final-check.txt](evidence/final-check.txt).
