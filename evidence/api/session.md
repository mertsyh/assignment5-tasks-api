# Recorded API session

Actual curl responses from a temporary empty database. The temporary server used
http://127.0.0.1:61263 and was shut down after the session. The JWT below expires after
one hour; its user was created in a temporary database. For normal local requests, set
`$BASE` to `http://localhost:8000`. The request bodies are in `evidence/api/`.

## Health

```powershell
curl.exe -sS -X GET "$BASE/health"
```

```text
HTTP 200
{"ok":true}
```

## Register

```powershell
curl.exe -sS -X POST "$BASE/auth/register" -H "content-type: application/json" --data-binary "@evidence/api/credentials.json"
```

```text
HTTP 201
{"id":1,"email":"curl-demo@example.com"}
```

## Login

```powershell
curl.exe -sS -X POST "$BASE/auth/login" -H "content-type: application/json" --data-binary "@evidence/api/credentials.json"
```

```text
HTTP 200
{"token":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoidXNlciIsInN1YiI6IjEiLCJpYXQiOjE3OTU5NjAxMTEsImV4cCI6MTc5NTk2MzcxMSwianRpIjoiMjAwYTk0YjMtMWMyYi00OTZiLThlNDItMjBkMzU0YjU1MGNiIn0.4_APe_V3YuOE6pcHgGzP6aMBURgSY8MLa9EMS1_9IsU"}
```

Use the returned token as `$TOKEN` in the following requests.

## Create a task

```powershell
curl.exe -sS -X POST "$BASE/api/tasks" -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" --data-binary "@evidence/api/create-task.json"
```

```text
HTTP 201
{"id":2,"userId":1,"title":"Read SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"status":"in-progress","priority":"high","createdAt":1795960111}
```

## List tasks with pagination and a filter

```powershell
curl.exe -sS -X GET "$BASE/api/tasks?page=1&limit=2&status=in-progress" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 200
{"items":[{"id":2,"userId":1,"title":"Read SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"status":"in-progress","priority":"high","createdAt":1795960111}],"page":1,"limit":2,"total":1}
```

## Read one task

```powershell
curl.exe -sS -X GET "$BASE/api/tasks/2" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 200
{"id":2,"userId":1,"title":"Read SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"status":"in-progress","priority":"high","createdAt":1795960111}
```

## Update a task

```powershell
curl.exe -sS -X PUT "$BASE/api/tasks/2" -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" --data-binary "@evidence/api/update-task.json"
```

```text
HTTP 200
{"id":2,"userId":1,"title":"Finish SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"status":"done","priority":"high","createdAt":1795960111}
```

## Task summary

```powershell
curl.exe -sS -X GET "$BASE/api/me/summary" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 200
{"todo":1,"in-progress":0,"done":1}
```

## Soft delete a task

```powershell
curl.exe -sS -X DELETE "$BASE/api/tasks/2" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 200
{"ok":true}
```

## Read after deleting

```powershell
curl.exe -sS -X GET "$BASE/api/tasks/2" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 404
{"error":"task not found","issues":[],"requestId":"96ffa668-fcc6-4f5f-8b36-3c81d16dcb9b"}
```

## Restore a task

```powershell
curl.exe -sS -X POST "$BASE/api/tasks/2/restore" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 200
{"id":2,"userId":1,"title":"Finish SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"status":"done","priority":"high","createdAt":1795960111}
```
