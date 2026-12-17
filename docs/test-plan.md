# Test plan

Owner: Safa (tester, end-to-end and release) · Reviewer: Anissa
Version 2 · Tue 24 Nov 2026 · Location: `docs/test-plan.md`

## 1. Scope

This is the team's test plan. It describes every test layer in one table, and the layers Safa
owns in full: end-to-end tests, manual gate checks, the usability test and release sign-off.
The other layers have their own detailed plans, linked below.

Tests are written from the SRS (Part 2), not from the code. Each functional requirement and
each alternate flow in SRS 3.2 is a test case, and [`traceability.csv`](traceability.csv) proves
it. Nobody is the only tester of their own code.

| Layer | Owner | Tool | Folder | Runs | Detail |
|---|---|---|---|---|---|
| Engine tests (properties, quality, time; REQ-42–48 and PERF-2 at engine level, plus the "different alternative" check for REQ-51–54) | Sara | pytest, Hypothesis | `backend/tests/engine/` | CI, every push; benchmark manually on the test server | [`engine-test-plan.md`](engine-test-plan.md) |
| API tests (every endpoint, every error code, security matrix; SEC-1–4, SEC-6, REL-1–3; the API-level generation checks REQ-41, REQ-49, REQ-50) | Liwa | pytest + httpx TestClient, test database | `backend/tests/api/` | CI, every push | Liwa's plan (link added when it exists) |
| Review of Liwa's API tests on his own endpoints (REQ-27–29, REQ-51–62), so nobody is the only tester of their own code | Sara | Code review | `backend/tests/api/` | On each pull request with those tests | Tester tab (Principles) |
| Load tests (PERF-1, PERF-3) | Liwa | Locust | `backend/tests/load/` | Manually on the test server | Report: `docs/performance-report.md` |
| Unit tests | Each module owner | pytest / Vitest | `backend/tests/unit/`, `frontend/src/**` | CI, every push | — |
| **End-to-end tests (use-case flows in the browser)** | **Safa** | Playwright | `e2e/` | CI nightly and before each gate | Section 3 |
| **Manual gate checks** (browsers, language, HTTPS) | **Safa** | Checklist | `docs/release-checklist.md` | Before each gate | Section 5 |
| **Usability test (USE-3, USE-4)** | **Safa with Lina** | Script + observation | `docs/usability/` | Sprint 5 | Section 6 |
| **Release sign-off** | **Safa** | Group-chat report | — | Each gate and final delivery | Section 7 |

| In scope (this plan, in full) | Out of scope (tested elsewhere, see the table above) |
|---|---|
| Use-case flows in the browser: E2E-1 to E2E-8 and E2E-CHAIN | Engine results and PERF-2 (Sara, engine test plan) |
| 360 px (USE-2) and Turkish (USE-1) runs | Every endpoint, every error code, security matrix, REL-1 to 3 (Liwa, API tests) |
| Manual browser, language and HTTPS checks (SEC-7) | PERF-1 and PERF-3 load tests (Liwa) |
| Usability test (USE-3, USE-4) | Unit tests of each module (module owners) |
| Bug workflow and release sign-off | |

## 2. Test setup

### Stack

Playwright runs against a local stack started with one command: back end + test
database + built front end. Every run starts from an empty database, so E2E-1 can register new
accounts in CI and locally.

### On the real server

The release candidate on the server (Sun 20 Dec) is different: verification emails would go
through Brevo to fake addresses (bounces, 300 emails/day limit), and the test-only seed endpoint
does not exist there. So on the server:

- the chain runs from **E2E-2 to E2E-7** with the seeded demo accounts;
- **E2E-1 is checked once by hand** with a real `@std.medipol.edu.tr` inbox.

### Test data

Each run starts from an empty test database with migrations applied and
`python scripts/seed.py` run (skill list, role list, demo accounts). Extra users and projects
are prepared through a seed endpoint available only in test mode, or through direct API calls.

### Seeded demo accounts

From `backend/scripts/seed.py`. The password is `SEED_DEMO_PASSWORD` (default in the script).
Demo accounts are never seeded with `APP_ENV=production`.

| Account | Role | Used in |
|---|---|---|
| `demo.instructor@medipol.edu.tr` | Instructor | E2E-3, E2E-5, E2E-6, E2E-8 |
| `demo.student1@std.medipol.edu.tr` | Student | E2E-2, E2E-3, E2E-4, E2E-7 |
| `demo.student2@std.medipol.edu.tr` | Student | E2E-4, E2E-7 |
| `demo.student3@std.medipol.edu.tr` | Student | E2E-4, E2E-7 (other team) |
| `demo.student4@std.medipol.edu.tr` | Student | E2E-4 |
| `demo.student5@std.medipol.edu.tr`, `demo.student6@std.medipol.edu.tr` | Student | Class list members for E2E-5 to E2E-8 |

E2E-1 registers new accounts with unique addresses per run (for example
`e2e-<run>@std.medipol.edu.tr` and `e2e-<run>@medipol.edu.tr`), because the seeded accounts are
already active.

### Email and clock

Verification and reset links are read from the development email log, not from Brevo.
E2E-5 needs the lock date to pass. How it passes depends on the target (agreed by Safa and
Yosr, Thu 17 Dec):

- **Mock (CI):** the page's clock is moved past the lock date (`page.clock.setSystemTime`; the
  mock locks the project on its next call, `frontend/src/mocks/clock.ts`).
- **Server (release candidate, Sun 20 Dec):** the server clock is **not** moved; there is no test
  hook on the server. E2E-5 creates its project with a lock date **5 minutes after the run
  starts** (Istanbul time; the input has minute precision), does its setup (profile, one pending
  request), then waits for the real lock date. The lock job runs every minute on the API
  (on by default; tf-api does not set `LOCK_JOB_ENABLED=false`; server clock NTP-synced;
  checked by Yosr, Thu 17 Dec), so the test
  reloads Find Teammates for up to 2 minutes after the lock date until "Requests are closed for
  this project" is shown, then goes on with step 2. E2E-5 therefore takes about 7 minutes per
  viewport on the server. The waiting step (`passLockDate()` in `e2e/tests/support.ts`) is
  Safa's change in `e2e/`.

### Variants

As in the Tester tab, every scenario also runs at a **360 × 740 viewport (USE-2)**.
**E2E-2 and E2E-7 also run in Turkish (USE-1).**

## 3. End-to-end scenarios

Columns: steps, expected result (SRS wording where the SRS gives it), requirements covered,
accounts, variants.

| ID | Steps | Expected result | Requirements | Accounts | 360 px (USE-2) | Turkish (USE-1) |
|---|---|---|---|---|---|---|
| **E2E-1** Register and log in | 1. Open the app, choose Register, enter a new `@std.medipol.edu.tr` address and a password. 2. Open the verification link from the email log. 3. Log in. 4. Repeat 1–3 with a new `@medipol.edu.tr` address. | After 1: confirmation that a link was sent; the account cannot log in yet. After 2: Log In page is shown. After 3: student home page with its project list (or "no projects"). After 4: instructor home page. The role comes from the domain only. | REQ-1, REQ-2, REQ-3, REQ-6 | New addresses (unique per run) | ✓ | — |
| **E2E-2** Complete the profile | 1. Log in as a student with no profile. 2. Fill skills with levels, experience, preferred roles, working preferences. 3. Fill the availability grid. 4. Save. 5. Reload the page. 6. Clear one required field and save. | After 4: profile saved. After 5: the saved values are shown (REL-3). After 6: nothing is saved and the missing field is identified. Skills and roles can only be picked from the shared lists. | REQ-8, REQ-9, REQ-10, REQ-11, REL-3 | `demo.student1` | ✓ | ✓ |
| **E2E-3** Create a project with a pasted class list | 1. Log in as the instructor. 2. Create a project: title, course, team size, required skills, preferred roles, lock date in the future. 3. Paste a class list with `demo.student1`, one invalid address and one duplicate. 4. Set the minimum team size larger than the maximum and save. 5. Correct it and save. 6. Log in as `demo.student1`. | After 3: the invalid address is listed and not added; the duplicate is added once; the number added is shown. After 4: nothing is saved and the team-size fields are highlighted (from the field keys in the 422 response). After 5: the project exists once. After 6: the student sees the project in their list and an in-app "added to project" notification. | REQ-30, REQ-31, REQ-32, REQ-36, REQ-39, REQ-6 | `demo.instructor`, `demo.student1` | ✓ | — |
| **E2E-4** Teammate request at the maximum | Setup: project with requests on, maximum links = 2, `demo.student1`–`4` on the class list with complete profiles. 1. Student 1 sends a request to student 2. 2. Student 2 sees the notification and accepts. 3. Student 1 sends a request to student 3 (student 1 is now at 2 links). 4. Student 4 tries to send a request to student 1. | After 1: request pending; student 2 gets an in-app notification. After 2: student 1 is notified of the answer; the link counts. After 4: refused with the exact text "This student cannot accept more requests", and student 1's link count is not shown. | REQ-17, REQ-18, REQ-19, REQ-20, REQ-24 | `demo.student1`–`4` (project set up through the API) | ✓ | — |
| **E2E-5** After the lock date, generate teams | Setup: project with 6 students, team size that can be split, requests on, one pending request. 1. Move the clock past the lock date. 2. As a student, open Find Teammates. 3. As the instructor, generate teams. | After 2: read-only, "Requests are closed for this project", the pending request shown as expired. After 3: every student in exactly one team; each team shows the status of each criterion. | REQ-14, REQ-26, REQ-41, REQ-43, REQ-44, REQ-47, REQ-50 | `demo.instructor`, `demo.student1`–`6` | ✓ | — |
| **E2E-6** Explanation, modify, publish | Continues from E2E-5. 1. Open one team's explanation. 2. Move a student to another team; check the preview; save. 3. Publish, acknowledging the warnings. | After 1: each criterion shown separately, shared hours next to the minimum, unmet role requirements named, no combined score. After 2: the preview shows recalculated statuses and warnings (team size) before saving. After 3: all teams published at once; generate and compare are no longer available. | REQ-55, REQ-56, REQ-57, REQ-58, REQ-60, REQ-61, REQ-64, REQ-65, REQ-66 | `demo.instructor` | ✓ | — |
| **E2E-7** Student sees the published team | Continues from E2E-6. 1. A student opens the "teams published" notification. 2. Opens My Team. 3. A student from another team opens My Team. | After 2: teammates' names, skills with levels, preferred roles and emails, plus the team's shared hours; no experience, explanation or gap analysis. After 3: the first team's emails are not visible. | REQ-27, REQ-28, REQ-65, SEC-3, SEC-4 | `demo.student1`, `demo.student2` (same team), `demo.student3` (other team) | ✓ | ✓ |
| **E2E-8** Compare alternatives (own data, not part of the chain) | Setup: its own project with a draft, not published. 1. Instructor selects Compare Alternatives. 2. Selects one alternative and confirms. | After 1: current draft and two alternatives side by side, summarised criterion by criterion, no combined score. After 2: a warning that it replaces the draft; the draft is replaced only after confirmation. | REQ-51, REQ-52, REQ-53 | `demo.instructor`, `demo.student1`–`6` | ✓ | — |
| **E2E-CHAIN** | E2E-1 to E2E-7 as one continuous story on one database. E2E-8 is not in the chain: the chain publishes in E2E-6 (after which compare is unavailable, REQ-66), and E2E-8 needs an unpublished draft. | Every step passes in order. This is gate G4. | All of the above | All of the above | ✓ | — |

## 4. Failure paths

The alternate and exceptional flows of SRS 3.2. Each one is a test case in one layer. E2E covers
the ones a user sees on screen; the API tests (Liwa) cover every flow letter as
`test_<use_case>_<flow>` (Tester tab). The traceability matrix records the test ID for each.

| Use case | Flows checked in the browser (E2E) | Covered in the API tests (Liwa) |
|---|---|---|
| Register / Log In | — | 3a, 4a, 5a, 5b, 6a, 6b, 7a, 10a, 10b, 10c, 13a, 13b |
| Manage Profile | 6a missing field (in E2E-2) | 1a, 2a–2c, 3a, 6a, 7a–7c |
| Find Teammates | 2b requests closed (E2E-5), 5c other student at the maximum (E2E-4) | 2a–2c, 3a, 3b, 5a–5f, 6a, 7a–7c, 9a–9c, 10a |
| View Assigned Team | — | 2a, 3a, 3b |
| Create Project | 5a invalid emails, 5b duplicates, 14a invalid settings (E2E-3) | 3a, 4a, 5a–5c, 7a, 13a, 14a, 14b, 15a |
| Generate Teams | — | 2a, 2b, 5a, 5b, 6a, 7a, 7b, 8a, 8b, 9a (engine cases: Sara) |
| Compare Alternatives | — | 1a, 2a, 2b, 3a–3d, 7a–7c, 9a, 10a (engine cases: Sara) |
| Explanation & Gap Analysis | — | 1a, 2a, 3a, 3b, 4a, 6a, 8a, 9a, 10a, 11a, 11b |
| Modify Teams | — | 2a, 4a, 5a, 6a, 7a, 7b, 8a, 8b, 9a |
| Approve & Publish | 4a warnings acknowledged (E2E-6) | 2a, 3a, 3b, 4a, 5a, 6a–6c, 8a |

Front-end behaviour on failure (checked in E2E and in the manual pass): a failed save keeps the
previous data and says so (REL-1); a command button is disabled while its request is pending
(REL-2); a disabled action explains why and what to do next (USE-5).

## 5. Manual gate checks

Before each gate (30 minutes, checklist in `docs/release-checklist.md`):
the two latest versions of Chrome, Firefox, Edge and Safari (SRS 1.3) on the happy path;
language switch on every screen; no English left in Turkish mode; HTTPS and the redirect from
HTTP (SEC-7). From G5, also the uptime monitor and backups (REL-4, with Yosr).

## 6. Usability test (USE-3, USE-4)

With Lina, Sprint 5 (script due Fri 11 Dec, test run Thu 17 Dec):

- 10 students who have not seen the system (decision D20).
- Task 1: "Create your profile and enter your weekly availability." Measure the time. Success:
  all required fields filled and availability saved within 10 minutes without help. Pass: at
  least 9 of 10.
- Task 2: "Show me how you would save your profile. Show me how you would go back to the
  project page." Pass: at least 9 of 10 identify both actions without help.
- Results in `docs/usability/results.md`, participant number only, no names.

## 7. Report and release sign-off

**Results:** E2E results come from the CI run (nightly and before each gate) and the manual
checklist in `docs/release-checklist.md`. Each passing test ID is written into the `test ids`
column of `traceability.csv`, and the row's status is updated.

**Bugs:** GitHub issue with the label `bug`, the REQ ID, steps to reproduce, expected result
(quoting the SRS) and actual result, and a screenshot or response body. Severity: S1 blocks a
use case's normal flow or leaks private data; S2 an alternate flow is wrong; S3 cosmetic or
wording. Assigned to the module owner. S1 fixed within 24 hours, S2 within the sprint. The fix
includes a test that fails before and passes after; the reporter closes the issue. After the
feature freeze (Fri 18 Dec) only S1 and S2 fixes are merged.

**Release sign-off** (each gate and final delivery): Safa posts in the group chat the CI status,
E2E results, traceability counts (tested / implemented / not started, plus the failed rows) and
open S1 and S2 bugs. No open S1: the leader may declare the gate passed.

## 8. Schedule

| Date (23:59 Istanbul) | Gate | What |
|---|---|---|
| Sun 22 Nov | G1 | This plan and the empty traceability matrix merged |
| Sun 29 Nov | G2 | Playwright set-up; E2E-1 and E2E-2 green in CI |
| Sun 6 Dec | G3 | E2E-3 and E2E-4 green in CI |
| Fri 11 Dec | — | Usability-test script in `docs/usability/` (with Lina); participants found (D20) |
| Sun 13 Dec | G4 | E2E-5, E2E-6, E2E-7 and E2E-CHAIN green |
| Thu 17 Dec | — | Usability test with 10 students run and recorded (with Lina) |
| Fri 18 Dec | G5 | Feature freeze; E2E-8 green; traceability matrix complete; release sign-off report |
| Sun 20 Dec | — | On the server: chain from E2E-2 to E2E-7 green with the seeded accounts, E2E-1 checked once by hand with a real `@std` inbox; manual browser check on the release candidate |

E2E-8 needs the compare screen (Wed 16 Dec). Target G5 (Fri 18 Dec); at the latest Sun 20 Dec,
together with the server run. If Compare Alternative Configurations is cut (D14), E2E-8 is
dropped with it.
