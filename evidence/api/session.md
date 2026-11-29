# Recorded API session

Actual curl responses from a temporary database. The server was stopped after capture. For
normal requests, set `$BASE` to `http://localhost:8000`. The token below belongs only to
the temporary database. Request files are in `evidence/api/`.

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
{"token":"3a7b3dde-0121-4e98-af32-7559ff83bdcd"}
```

Use the returned token as `$TOKEN` in the following requests.

## Create a task

```powershell
curl.exe -sS -X POST "$BASE/api/tasks" -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" --data-binary "@evidence/api/create-task.json"
```

```text
HTTP 201
{"id":2,"userId":1,"title":"Read SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"status":"in-progress","priority":"high","createdAt":1795952247}
```

## List tasks with pagination and a filter

```powershell
curl.exe -sS -X GET "$BASE/api/tasks?page=1&limit=2&status=in-progress" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 200
{"items":[{"id":2,"userId":1,"title":"Read SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"status":"in-progress","priority":"high","createdAt":1795952247}],"page":1,"limit":2,"total":1}
```

## Read one task

```powershell
curl.exe -sS -X GET "$BASE/api/tasks/2" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 200
{"id":2,"userId":1,"title":"Read SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"status":"in-progress","priority":"high","createdAt":1795952247}
```

## Update a task

```powershell
curl.exe -sS -X PUT "$BASE/api/tasks/2" -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" --data-binary "@evidence/api/update-task.json"
```

```text
HTTP 200
{"id":2,"userId":1,"title":"Finish SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"status":"done","priority":"high","createdAt":1795952247}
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
{"error":"task not found","issues":[]}
```

## Restore a task

```powershell
curl.exe -sS -X POST "$BASE/api/tasks/2/restore" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 200
{"id":2,"userId":1,"title":"Finish SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"status":"done","priority":"high","createdAt":1795952247}
```
