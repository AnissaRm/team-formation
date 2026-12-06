# `tests/api` — Owner: Liwa

API tests of every endpoint and the security matrix (Sara reviews the tests of Liwa's own modules).

## Harness

Depends on Yosr's `test/db-fixture` (PR #22), which provides `db_session`,
`app`, and `client` from `tests/conftest.py`. Factories flush without committing;
the request sees those rows and the outer transaction rolls back after each test.

- `user_factory(role="student", status="active", **overrides)` creates a unique
  account with a real password hash. Default password: `Test-password-123`.
- `project_factory(instructor=None, **overrides)` creates a project and, if needed,
  its instructor owner.
- `login_as(user)` sets a signed session cookie on `client`, replacing any previous
  session. It does not mock auth dependencies or exercise the login endpoint.
- `movable_clock` freezes UTC application time; use `.advance(hours=8)` or
  `.set_now(aware_datetime)`. Time is reset during teardown.

From `backend`, with `TEST_DATABASE_URL` pointing to a disposable PostgreSQL
database whose name contains `test`, run:

```sh
python -m pytest tests/api -q
python -m ruff check tests/api
```

The shared fixture drops and rebuilds that test database's schema. Without the
variable, database tests skip; skips do not count as passing integration checks.

`test_harness.py` uses test-only routes for session, account-status, role and expiry
checks. Real `/auth/login` and profile API tests remain due when those endpoints
land. This branch also needs current main's PostgreSQL CI setup before handover.
