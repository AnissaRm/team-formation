# Data retention (D13, SEC-5)

Owner: Yosr. Verified by: Sara (review). The rule is D13 in `docs/decisions.md`.

## Rule

- A project's data is deleted once the grades are final, at the latest at the end of the
  semester.
- Student accounts and profiles that belong to no other project are deleted with it.
- Nothing is deleted automatically. The deletion script is run by hand at the instructor's
  request; it first shows what it would delete and deletes only when confirmed.
- The production database is deleted when the hosting stops after the course (D1).

## What is deleted

1. The project. Through the `ON DELETE CASCADE` foreign keys of migration 0001 this removes
   its class list and profile snapshots, skill and role requirements, teammate requests,
   generation runs, team configurations, teams, team members and notifications.
2. Every student on its class list who is on **no other** project's class list: the account,
   the profile and all its versions, and the student's sign-in tokens, notifications and
   idempotency keys.

Kept: the instructor's account, every other project, and students who are also on another
project (their data is still needed there).

Profile versions are immutable (REQ-12, a database trigger blocks UPDATE and DELETE). D13 is the
only exception: the script turns the trigger off inside its own transaction, deletes the
versions, and turns it back on before committing. If anything fails, the rollback also turns it
back on.

## How it is run

From `backend/` on the production server's Shell, with `DATABASE_URL` set:

| Command | What it does |
|---|---|
| `python scripts/delete_project_data.py list` | lists every project with its id |
| `python scripts/delete_project_data.py <project id>` | shows what would be deleted, then asks you to type `DELETE` |

Anything other than `DELETE` deletes nothing. A deletion cannot be undone except from a backup.

Tests: `backend/tests/db/test_delete_project_data.py` and
`test_deleting_a_project_removes_its_data` in `test_migration_0001.py`.
