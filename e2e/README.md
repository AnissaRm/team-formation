# End-to-end tests — Owner: Safa

Playwright tests of the use-case flows (E2E-1 … E2E-8 and the full chain), as defined in
`docs/test-plan.md` §3. Every scenario runs twice: at 1280 × 800 (`desktop`) and at 360 × 740
(`mobile`, USE-2).

| ID | File | Status |
|---|---|---|
| E2E-1 Register and log in | `tests/e2e-1-register-login.spec.ts` | G2 |
| E2E-2 Complete the profile | `tests/e2e-2-profile.spec.ts` | G2 |
| E2E-3 Create a project with a pasted class list | `tests/e2e-3-create-project.spec.ts` | G3 |
| E2E-4 Teammate request at the maximum | `tests/e2e-4-teammate-requests.spec.ts` | G3 |
| E2E-5 After the lock date, generate teams | `tests/e2e-5-lock-and-generate.spec.ts` | G4 |
| E2E-6 Explanation, modify, publish | `tests/e2e-6-explain-modify-publish.spec.ts` | G4 |
| E2E-7 Student sees the published team | `tests/e2e-7-student-sees-team.spec.ts` | G4 |

## Run locally (Windows PowerShell or any shell)

```
cd frontend
npm ci
cd ..\e2e
npm ci
npx playwright install chromium
npx playwright test
```

`npx playwright test` (mock is the default target) starts the front end with the mock server by itself (port 5174, logged out).
Useful options: `--project=desktop`, `--headed`, `--ui`, and `npx playwright show-report` after a failure.

## Targets

- `E2E_TARGET=mock` (default): front end + MSW mock server. Verification links use the mock
  token `valid`. The mock forgets everything on a page reload, so "cannot log in before verifying"
  is only checked on the stack.
  E2E-4 takes turns as one instructor and four students (`demo.student1` … `demo.student4`) in
  one page, so it logs out and in instead of reloading. The mock seeds students 2 to 4 as
  classmates with complete profiles; they join a project when its class list names them.
  E2E-5 passes the lock date by moving the page's clock (`page.clock.setSystemTime`): the mock
  runs in the page and locks a project created in the app once its lock date has passed, expiring
  its pending requests (`frontend/src/mocks/clock.ts`). Students 5 and 6 are only class-list
  members, so they need no account.
  E2E-6 "continues from E2E-5": the mock starts empty for every test, so it repeats E2E-5's
  instructor steps (project, lock date passed, teams generated) before its own.
  E2E-7 "continues from E2E-6" the same way (E2E-6's instructor steps, then publish), and runs
  the student part in English and in Turkish. After E2E-6 moves student 1 to Team 2, students
  1, 2, 4 and 6 share a team on the mock, so the student from another team is **student 3**
  (test plan §2 and §3). On the stack the engine decides the teams, so E2E-6 and E2E-7 read who
  is in which team from Edit teams (`readTeams()`) and move student 1 to the other team.
- `E2E_TARGET=stack`: a running stack at `E2E_BASE_URL` (back end + test database + built front end).
  Also needs `E2E_PASSWORD` (`SEED_DEMO_PASSWORD`). Runs one scenario at a time, because the
  runs share the seeded accounts. Switch CI to this once auth and profiles run on the test server.
- Lock date on the stack (E2E-5 – 7): nothing moves the server's clock (no test-only endpoints),
  so these scenarios create their project with a lock date a few minutes ahead
  (`createProject({ lockInMinutes })`: 5 for E2E-5, whose students act before the lock, 1 for
  E2E-6 and E2E-7) and `passLockDate()` waits until it has passed, plus 70 s: the lock job
  runs every minute, and the dashboard shows a project as locked only after it has run.
  E2E-5 then reopens Find Teammates for up to 2 minutes until "Requests are closed" shows.
  This works the same on the real server. The stack timeout is 10 minutes per scenario.
- Accounts on the stack (E2E-5 – 7): `demo.instructor` and `demo.student1` – `6` can log in with
  `E2E_PASSWORD`, and `demo.student2` has a complete profile (E2E-5 sends that student a request).
  E2E-5 completes student 1's profile, which E2E-7 needs, so run them in order:
  `npx playwright test e2e-5 e2e-6 e2e-7`. Every run leaves its projects on the server.
- Verification links on the stack: not decided. There are no test-only endpoints (agreed 24 Nov);
  one option is the console email backend writing to a file that Playwright reads, outside
  production only. To be agreed with Yosr before it is built. Until then E2E-1 runs on the mock
  in CI and is checked once by hand on the server.

CI: `.github/workflows/e2e.yml` runs the suite on every pull request that touches `frontend/`,
`e2e/` or the contract.
