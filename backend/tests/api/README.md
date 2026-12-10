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
checks.

## G2 auth and profile coverage

Run the suites together from `backend` with the disposable PostgreSQL fixture:

```sh
python -m pytest tests/api/test_auth_profile_flows.py tests/api/test_student_project_list.py tests/unit/auth tests/unit/profiles
```

The suites under `tests/unit` also exercise real HTTP routes and PostgreSQL. The
table maps the alternate flows in section 3.2 of the SRS to those tests and the
cross-request recovery tests in this directory.

| Use case | Flows | Coverage |
| --- | --- | --- |
| Register / Log In | 3a, 4a, 5a, 5b, 6a, 7a, 10a | `tests/unit/auth/test_auth_api.py` covers existing-account login, registration validation, duplicate addresses, inactive accounts, verification and credential errors. |
| Register / Log In | 6b, 10b, 10c | `test_auth_profile_flows.py` checks registration rollback and retry, login after a storage outage, and replacement of an expired reset link. The auth suite also checks generic reset responses. |
| Register / Log In | 13a, 13b | `test_student_project_list.py` covers the empty project list and retry after a storage outage through `GET /projects`. |
| Manage Profile | 1a, 2b, 2c, 3a, 6a, 7c | `tests/unit/profiles/test_profiles_api.py` covers session checks, empty profiles, snapshot dates, catalog and field validation, and repeated saves. |
| Manage Profile | 2a, 7a, 7b | `test_auth_profile_flows.py` checks retrying a read, preserving the previous version after a failed write, and the snapshot date after a live edit. |
