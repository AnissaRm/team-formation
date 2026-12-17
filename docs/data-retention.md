# Data retention (D13, SEC-5)

Owner: Yosr. Verified by: Sara (review).

## Rule

A project's data is kept for **180 days after its lock date**, then deleted. 180 days covers
the rest of the semester, the grading period and appeals. An instructor can also ask for a
project to be deleted earlier.

## What is deleted

Deleting the project row removes, through the `ON DELETE CASCADE` foreign keys of
migration 0001:

- the class list (`class_list_entries`) and the profile snapshots taken at the lock date
- the project's skill and role requirements
- teammate requests
- generation runs, team configurations, teams and team members
- the project's notifications

## What is kept

User accounts, profiles and profile versions. They belong to the student, not to one
project; the student keeps using them for the next project and can change them at any time.

## How it is run

`backend/scripts/delete_project_data.py`, from `backend/`, with `DATABASE_URL` set:

| Command | What it does |
|---|---|
| `python scripts/delete_project_data.py expired` | lists the projects past the rule (dry run) |
| `python scripts/delete_project_data.py expired --yes` | deletes them |
| `python scripts/delete_project_data.py project <id> --yes` | deletes one project now, on request |

Without `--yes` the script deletes nothing. It is run by hand on the production server's
Shell at the end of each semester; the deletion cannot be undone except from a backup.

Tests: `backend/tests/db/test_delete_project_data.py` and
`test_deleting_a_project_removes_its_data` in `test_migration_0001.py`.
