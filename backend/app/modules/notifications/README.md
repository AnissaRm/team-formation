# Module `notifications`

**Owner: Liwa.** Requirements: REQ-7.

In-app notifications and the notify() helper.

## Calling the helper (Sara and Yosr)

```python
from app.modules.notifications.service import notify

notification = notify(
    db,
    user_id=student.id,
    notification_type="added_to_project",
    project_id=project.id,
    payload={"projectTitle": project.title},
)
```

`db` is the caller's SQLAlchemy session. The helper validates the event and payload,
creates the notification, and flushes; it never commits or sends email. A rollback
of the calling operation also removes its notification. The returned response has
the notification ID and timestamps. Calls for multiple recipients use the same
session. Authorization, event selection and duplicate-command/idempotency checks
belong to the calling operation: call once per event/recipient, not again on a
successful-command retry. Two independent calls intentionally create two messages.

`notify` handles project, lock-date and teammate-request events. For the two team
events use the D32 helper below.

This helper is internal, not an HTTP endpoint for clients to send notifications.
It accepts an existing user ID; deferred notifications for accounts not yet created
are the caller's responsibility. `project_id` may be `None` as allowed by the API.

## Team change and publication (D32 contract change)

For Modify Teams flow 9a and Approve & Publish flow 8a, finish the assignment
writes, then call `commit_and_notify_teams` while the save is pending. The helper
commits the assignment before creating notifications in a separate transaction.
Pass one team number per affected account. A draft edit has an empty recipient map.

```python
outcome = commit_and_notify_teams(
    db, "team_changed", project_id=project.id, project_title=project.title,
    recipients=team_numbers_by_user,
)
```

Use `teams_published` for publication. A failed assignment commit raises the
save error and creates no notifications. A failed notification batch rolls back
all its messages. The instructor still receives HTTP 200 with the saved teams
or publication result. Include `outcome.model_dump(by_alias=True)` in that response.

| Required response field | Instructor UI |
| --- | --- |
| `"notificationFailed": true` | Show the saved result and tell the instructor that students could not be notified. |
| `"notificationFailed": false` | Show the saved result. Delivery succeeded or there were no recipients. |

Both `POST /projects/{projectId}/teams/changes` and `POST /projects/{projectId}/publish`
include this field. The save response retains the existing configuration fields.
On a replay, return the original outcome and skip notification creation. The
teams/changes caller will use Sara's shared D33 replay helper once available.

## Payload handoff (Lina and Safa)

These are the existing `NotificationPayload` fields from `docs/api/openapi.yaml`.
All events require `projectTitle`. No translated sentence or private profile data
is included. Unknown fields are rejected before writing to the database.

| Type | Additional required payload fields |
| --- | --- |
| `added_to_project` | None |
| `lock_date_changed` | `newLockAt` (timezone-aware timestamp, serialized in UTC) |
| `request_received`, `request_accepted`, `request_declined`, `request_cancelled`, `request_expired`, `request_withdrawn` | `otherStudentName` |
| `teams_published`, `team_changed` | `teamNumber` |

Optional fields that are unused are omitted. The notification envelope still
includes nullable `projectId` and `readAt`. Timestamps come from `core.clock` and
are serialized in UTC; the UI displays them in Istanbul time and translates `type`.

## HTTP endpoints

- `GET /api/v1/notifications`: the current user's messages, newest first, with
  `unreadCount` and `items`. Equal timestamps are ordered by ID for stability.
- `POST /api/v1/notifications/{notificationId}/read`: mark an owned message read;
  return empty 204. Missing and other users' IDs both return 404 `NOT_FOUND`.
- `POST /api/v1/notifications/read-all`: mark only the current user's unread
  messages read; return empty 204, including for an empty inbox.

Both roles are supported. All three endpoints require an active signed-in account.
Writes require `X-Requested-With: fetch` through the shared application guard.
Repeated read operations preserve the first `readAt` timestamp.

## Validation and dependencies

From `backend`, with a disposable `TEST_DATABASE_URL` configured:

```sh
python -m pytest tests/api/test_notifications.py tests/api/test_harness.py -q
python -m ruff check app/modules/notifications app/db/repositories/notifications.py tests/api
```

The test database fixture rebuilds that database's schema; do not use a real-data
database. Tests use the real application routes and PostgreSQL, including payloads,
ownership, unread counts, read idempotency, auth, request guards and rollback.

The notification API tests use the harness from PR #23.
`app/db/repositories/notifications.py` provides
`create`, `list_for_user`, `mark_read`, and `mark_all_read`, and contains all SQL.
Sara should independently review the API tests for Liwa's endpoints. Handoff is
complete after review/merge and Sara/Yosr confirming the helper works for callers.

Files: `router.py` (HTTP only), `schemas.py` (Pydantic request/response models), `service.py` (business rules). No SQL here — use the repositories in `app/db/repositories/`. The endpoint list is in the roadmap's *Shared contracts* tab, section 5, and later in `docs/api/openapi.yaml`.
