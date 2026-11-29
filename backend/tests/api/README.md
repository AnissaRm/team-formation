# `tests/api` — Owner: Liwa

API tests of every endpoint and the security matrix (Sara reviews the tests of Liwa's own modules).

## G2 auth and profile coverage

Run the three suites together from `backend` with the disposable PostgreSQL fixture:

```sh
python -m pytest tests/api/test_auth_profile_flows.py tests/unit/auth tests/unit/profiles
```

The suites under `tests/unit` also exercise real HTTP routes and PostgreSQL. The
table maps the alternate flows in section 3.2 of the SRS to those tests and the
cross-request recovery tests in this directory.

| Use case | Flows | Coverage |
| --- | --- | --- |
| Register / Log In | 3a, 4a, 5a, 5b, 6a, 7a, 10a | `tests/unit/auth/test_auth_api.py` covers existing-account login, registration validation, duplicate addresses, inactive accounts, verification and credential errors. |
| Register / Log In | 6b, 10b, 10c | `test_auth_profile_flows.py` checks registration rollback and retry, login after a storage outage, and replacement of an expired reset link. The auth suite also checks generic reset responses. |
| Register / Log In | 13a, 13b | Student project-list responses belong to `GET /projects`, introduced separately in [PR #16](https://github.com/AnissaRm/team-formation/pull/16). |
| Manage Profile | 1a, 2b, 2c, 3a, 6a, 7c | `tests/unit/profiles/test_profiles_api.py` covers session checks, empty profiles, snapshot dates, catalog and field validation, and repeated saves. |
| Manage Profile | 2a, 7a, 7b | `test_auth_profile_flows.py` checks retrying a read, preserving the previous version after a failed write, and the snapshot date after a live edit. |
