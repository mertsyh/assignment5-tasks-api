# Recorded API session

Actual curl responses from a temporary empty database. The temporary server used
http://127.0.0.1:55666 and was shut down after the session. The JWT below expires after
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
{"token":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoidXNlciIsInN1YiI6IjEiLCJpYXQiOjE3OTU5NjE5MDAsImV4cCI6MTc5NTk2NTUwMCwianRpIjoiZDc3ZTA2MzgtMDFmOC00NWJkLTg0ZmUtYzU0ZDNkYTE2NDFkIn0._j9LgKoB5og6Cvy8jlJwpKdhuQup4aAaMfAbqemLyd4"}
```

Use the returned token as `$TOKEN` in the following requests.

## Create a task

```powershell
curl.exe -sS -X POST "$BASE/api/tasks" -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" --data-binary "@evidence/api/create-task.json"
```

```text
HTTP 201
{"id":2,"userId":1,"title":"Read SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"attachment":null,"status":"in-progress","priority":"high","createdAt":1795961900}
```

## List tasks with pagination and a filter

```powershell
curl.exe -sS -X GET "$BASE/api/tasks?page=1&limit=2&status=in-progress" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 200
{"items":[{"id":2,"userId":1,"title":"Read SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"attachment":null,"status":"in-progress","priority":"high","createdAt":1795961900}],"page":1,"limit":2,"total":1}
```

## Read one task

```powershell
curl.exe -sS -X GET "$BASE/api/tasks/2" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 200
{"id":2,"userId":1,"title":"Read SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"attachment":null,"status":"in-progress","priority":"high","createdAt":1795961900}
```

## Update a task

```powershell
curl.exe -sS -X PUT "$BASE/api/tasks/2" -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" --data-binary "@evidence/api/update-task.json"
```

```text
HTTP 200
{"id":2,"userId":1,"title":"Finish SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"attachment":null,"status":"done","priority":"high","createdAt":1795961900}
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
{"error":"task not found","issues":[],"requestId":"3dde4be0-3e9a-458f-96fa-8eebfc0bac01"}
```

## Restore a task

```powershell
curl.exe -sS -X POST "$BASE/api/tasks/2/restore" -H "Authorization: Bearer $TOKEN"
```

```text
HTTP 200
{"id":2,"userId":1,"title":"Finish SQLite notes","courseCode":"SEN0415","dueDate":"2030-12-01","deletedAt":null,"attachment":null,"status":"done","priority":"high","createdAt":1795961900}
```
