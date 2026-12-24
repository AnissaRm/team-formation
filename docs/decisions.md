# Decision log

Owner: Anissa. Every decision is posted in the group with its reasons; anyone may object
within 24 hours with a reason, otherwise it is recorded here. Numbers match the roadmap's
*Decisions & open questions* tab. Part 2 (the SRS) is the source of truth; these decisions
fill the gaps it leaves open.

## Process and project

| # | Date | Decision |
|---|---|---|
| A1 | 13 Nov 2026 | Part 2 (SRS) overrides Part 1 wherever they differ. |
| A2 | 13 Nov 2026 | Part 3 is due Wed 2 Dec 2026; the final system is due in the last one to two weeks of December. |
| A3 | 13 Nov 2026 | Anissa owns the team formation engine; Sara takes the project setup and approval endpoints and keeps the engine tests. |
| A4 | 15 Nov 2026 | The team communicates by text in the group chat; calls only when needed. |
| A5 | 15 Nov 2026 | First deadlines moved: repository and first decisions by Wed 18 Nov; design freeze stays Sun 22 Nov. |
| A6 | 17 Nov 2026 | The leader makes all open decisions after input from the named members; the team has 24 hours to object. |
| A7 | 19 Nov 2026 | Project requirements are optional and never have to be a perfect fit. Only title, course name, team-size range and profile lock date are required. Required skills, preferred roles, the experience requirement and minimum shared hours may stay empty (none / off / 0). The system never refuses to form teams because requirements cannot be met; it reports Weak / Missing / Not met instead (REQ-47). |

## Product decisions (agreed by the whole team, 19 Nov 2026)

| # | Topic | Decision | Reason |
|---|---|---|---|
| D3 | Availability grid | Monday to Sunday, 08:00–22:00, one-hour slots (98 slots). A slot is stored as `day * 24 + hour`, day 0 = Monday. | REQ-10 requires one-hour slots, the same grid for everyone, but no range. |
| D4 | Number of teams | The instructor's team-size range is always respected and never changed by the system. Within it, the system makes as few teams as possible and team sizes differ by at most one (58 students, size 4–5 → 12 teams: ten of 5, two of 4). The same settings always give the same number of teams; no randomness. If the class cannot be split in the range, generation stops with an explanation and suggests up to three ranges that work (7 students, size 4–5 → 3–5 or 4–7); the instructor picks one or types their own. | REQ-43/44 do not say which team count to use. Fewest teams helps skill coverage and is easy to explain; suggestions satisfy REQ-43 and USE-5. |
| D5 | Students with a missing or incomplete profile | Treated like an empty profile: placed in a team like everyone else and counted for team size, but counted as having no skills, roles or experience, and left out of the shared-hours calculation. The team shows the "profile incomplete" marker so the instructor is warned. | REQ-45 places and marks them but does not say how they count; read literally, REQ-46(d) would give their team zero shared hours. |
| D6 | Link and session lifetimes | Verification link 24 hours, password-reset link 1 hour, login session 8 hours. | REQ-3 and REQ-5 mention expiry without a duration. |
| D7 | Password policy | At least 8 characters; nothing else (no forced digits or symbols, no expiry). | Not in the SRS; kept simple. |
| D15 | UI library | Mantine (React component library: forms, tables, modals, date-time picker, notifications). Lina's Figma colours and fonts go into the Mantine theme. Custom components: AvailabilityGrid, StatusBadge, TeamCard, StudentCard. *Changed 22 Nov 2026; first recorded as Tailwind CSS + Radix UI.* | The front-end starter code already uses Mantine and the UI designer agrees; Mantine includes the date-time picker and notifications we need. |
| D16 | Back-end module ownership | Profiles → Yosr; shared skill/role lists and Find Teammates → Sara; Modify Teams, View Assigned Team and notifications → Liwa (as in the roadmap's Start here tab). | These modules had no owner in Part 1's role descriptions. |
| D18 | Time zone | Dates are stored in UTC and always entered and shown in Istanbul time (Europe/Istanbul). | Simplest for the server and database; users only ever see Istanbul time. |

## Decided 22 Nov 2026 (posted in the group; objections until Mon 23 Nov, 15:00)

| # | Topic | Decision | Reason |
|---|---|---|---|
| D8 | Initial skill and role lists | 58 technical skills (languages, web, mobile, data and AI, tools and cloud, testing and design, networks, security, embedded and hardware); no soft skills. Six roles: Team Leader, Database Administrator, UI Designer, Front-End Developer, Back-End Developer, Tester. The lists live in `backend/scripts/seed.py`; instructors can add entries (REQ-34). | Students choose only from these lists (REQ-9) and instructors pick required skills from them, so the skill list must be broad. |
| D11 | Class-list students without an account | The `added_to_project` notification is created when the account is verified: the verify step calls `projects.service.link_new_account(session, user)` (Sara's module). Other notifications go only to existing accounts. | REQ-32 shows the project once the student registers; a notification needs an account. |
| D12 | Lowering the maximum number of links | Accepted links stay; pending requests are withdrawn (REQ-40); a student at or above the new maximum cannot send or receive new requests. | Accepted links are agreements between two students and are not undone by a settings change. |
| D22 | App name | Ekip on screens and in the browser tab; the report title stays "Intelligent University Team Formation System". | A short interface name; the formal title stays in the reports. |
| D23 | Error codes | Added `INTERNAL_ERROR` (500, unexpected error), `INVALID_CREDENTIALS` (401, wrong email or password) and `ACCOUNT_NOT_VERIFIED` (403). `OUT_OF_RANGE` already existed. | Needed by the core error handler and the login flow (input: Yosr, Safa). |
| D24 | Engine workers and "no alternative" | `generate()` takes `workers` (8 by default; 1 in the repeatability test, because CP-SAT with several workers is not exactly repeatable). When no different configuration exists, the engine raises `NoAlternativeFound` (API code `NO_ALTERNATIVE_FOUND`). | Questions 2 and 3 of Sara's engine test plan. |
| D25 | Project requirements check | The student's project page shows the project's required skills (with minimum level) and preferred roles next to the student's profile, marks the ones missing or below the level, and lets the student add or raise them before the lock date. Saving updates the one reusable profile (`PUT /profile`); after the lock date the check is read-only (REQ-12). API: `ProjectStudentView` includes `skillRequirements` and `roleRequirements`. | A profile is written before the student knows a project's needs, so a skill they have but never listed would show as Missing. No requirement changes (REQ-8, REQ-12). |
| D1 | Hosting | Render: an always-on Starter web service for the API plus managed PostgreSQL 16 (Basic plan), HTTPS included; about $13–15 a month until final delivery. Yosr sets it up and pays; the others send her their share. | SRS 1.3 needs a server that does not sleep and REL-4 asks 99 % availability; free tiers sleep or expire (input: Yosr). |
| D2 | Email provider | Brevo free plan (300 emails a day) with one verified sender. The test email reached the inbox at `@std.medipol.edu.tr` (Anissa, Lina). `@medipol.edu.tr` is checked with the course instructor or TA before the final demo; demos use the seeded demo instructor. `EMAIL_BACKEND` keeps the provider switchable. | Registration needs the verification link (REQ-3); the free plan is far above our volume (input: Yosr). |

## Decided 23 Nov 2026

| # | Topic | Decision | Reason |
|---|---|---|---|
| D26 | "Send a reminder" button | Not adopted: the instructor's project overview has no "Send a reminder" button. The instructor can remind students in class. Decided by Lina (UI designer) from the leader's trade-offs. | It is in neither the SRS nor the API; email is allowed only for verification and password reset (REQ-7); the students who most need a reminder often have no account yet, so an in-app reminder could not reach them. Adding it after the design freeze would change the frozen API, the NotificationType enum, tests and Part 3. |

## Decided 25 Nov 2026

| # | Topic | Decision | Reason |
|---|---|---|---|
| D10 | Part 2 feedback | No instructor feedback on Part 2 requires changes (full grade). Part 3 section 1.2 keeps “no requirement changed” and lists the design refinements. | Nothing to apply; the draft note in 1.2 is deleted. |
| D27 | Fonts | Self-hosted with `@fontsource` (Inter, Source Serif 4), not loaded from Google Fonts. Safa adds the dependency in a separate PR (#28); Lina then switches `tokens.css`. | No visitor IP address is sent to a third party (KVKK) (input: Lina, Safa). |
| D28 | Project and class-list repository functions | Written by Sara in `backend/app/db/repositories/projects.py` (PR by Fri 27 Nov; Yosr reviews as folder owner). Yosr’s Mon 30 Nov item keeps the repositories for requests and configurations; notifications are in Liwa’s #24. | Sara’s `projects/` endpoints are due before Yosr’s repositories (question: Sara). |
| D29 | Part 3 class diagram | Every object in a sequence diagram is an instance of a class in Fig 2.2: GenerationRun (entity) and the «control» classes GenerationController, TeammateRequestController and TeamModificationController are added. The React pages (boundary) are not shown, and section 2.2 says so. | Class diagram and sequence diagrams must agree (course notation). |

## Decided 30 Nov 2026 (posted in the group; objections until Tue 1 Dec, 19:30)

| # | Topic | Decision | Reason |
|---|---|---|---|
| D30 | Self-calls in sequence diagrams | The self-calls `buildAndSolveModel()` (Fig 3.1) and `rankByComplementAndProjectFit()` (Fig 3.2) are not added to Fig 2.2. Part 3 section 3.1 says in one sentence that they are internal steps of the controller. | They are internal steps, not operations that another object calls, and Fig 2.2 stays as reviewed for the hand-in (input: Sara, Lina). |
| D31 | TeamModificationController in Part 3 | Operations `getTeams(projectId)`, `previewChange(operation, baseRevision)` and `saveChange(operation, baseRevision, acknowledgeWarnings, idempotencyKey)`. The project ID comes from the URL; the key comes from the `Idempotency-Key` header (REL-2). | Matches the API (`POST /projects/{id}/teams/changes/preview` and `POST /projects/{id}/teams/changes`) and Fig 3.3 (input: Lina, Liwa, Safa). |
| D32 | Notification failure after a team change | `team_changed` and `teams_published` notifications are created after the change is committed. If creating them fails, the change stays and the response carries `notificationFailed: true`, so the Instructor is warned. All other notifications stay in the same transaction as their change (roadmap Shared contracts section 8). Contract change in #24: the response of `POST /projects/{id}/teams/changes` (`SaveChangeResult`) and `PublishResult` both carry `notificationFailed`. Sara applies it to publish. | SRS Modify Teams 9a and Approve & Publish 8a keep the change when the notification fails (question: Liwa). |
| D33 | Idempotency-Key replay helper | One shared helper in `backend/app/db/repositories/idempotency.py`, written by Sara (needed first in #16 for `POST /projects`), reviewed by Yosr as folder owner, reused by Liwa for `POST /projects/{id}/teams/changes`. Refinement (Yosr, 1 Dec): after the notify step, teams/changes calls the helper's `save()` again to store `notificationFailed`, so a replay with the same key returns the first full response. Publish has no key; it is safe to repeat through its state checks. | REL-2: a repeated key from the same user within 24 hours returns the first response; one helper keeps both endpoints identical (question: Sara). |

## Decided 2 Dec 2026 (posted in the group; objections until Thu 3 Dec, 18:45)

| # | Topic | Decision | Reason |
|---|---|---|---|
| D34 | Configuration and generation-run repository functions | Written by Anissa in `backend/app/db/repositories/configurations.py` and `generation_runs.py` (#49; Yosr reviewed as folder owner), as in D28. No schema change. Yosr's Mon 30 Nov item is the requests repository only (#51). A new draft's `revision` is the old draft's revision + 1 (1 only for the first draft), so a page still showing the old draft gets `STALE_REVISION`. | The generation-runs endpoints (G3) needed them before Yosr's repositories. A revision that only grows keeps the stale-data check of Modify Teams and Publish working after a regeneration (contract section 4). |
| D35 | Where a generation run executes | On one background thread in the API process, not in a separate process. The run is committed before the job starts; one run at a time on the server; tests run the job inline. Runs left running are marked failed at server start-up and after 10 minutes (#50). | CP-SAT solves without holding Python's GIL, so the API stays responsive; no extra process on the 0.5-CPU server; nothing to pickle on Windows. Replaces the `ProcessPoolExecutor` of the roadmap's Back-End tab, step 4. |

## Decided 3 Dec 2026 (posted in the group; objections until Fri 4 Dec, 15:35)

| # | Topic | Decision | Reason |
|---|---|---|---|
| D17 | Turkish interface text | No outside proofreader. Each feature owner writes the Turkish keys of their own feature (`frontend/src/i18n/tr/<feature>.json`), and every pull request that adds or changes Turkish text is reviewed by a teammate who speaks Turkish. The full Turkish pass stays in Sprint 5 (Wed 16 Dec), and the usability test (Thu 17 Dec) is the final check. | USE-1 requires every text in Turkish. Checking the Turkish in each pull request catches mistakes when the text is written and does not depend on anyone outside the team; the full pass and the usability test with real students are the final checks. |

## Decided 9 Dec 2026 (posted in the group; objections until Thu 10 Dec, 13:30 for D36 and 17:00 for D21; no objection)

| # | Topic | Decision | Reason |
|---|---|---|---|
| D9 | Final delivery | Sun 27 Dec 2026. Part 4 Final Report and each member's peer evaluation form are due that day (time: see the course page). The live demo of the deployed app is that day: one presenter with screen sharing and microphone, no slides or camera; the professor asks us to click around; no alternative date, everybody present. The repository link goes in Part 4 section 3.1 and must open for the professor, so the repository is made public before the demo after a secret check, if all six agree. *Changed 19 Dec 2026; first recorded as Wed 23 Dec.* | Given by the course instructor in the Week 12 and 13 lectures (2 and 9 Dec); not a team decision. |
| D21 | Working preferences in the instructor view | Instructors see a student's working preferences only in the full-profile view (`GET /projects/{id}/class-list/{entryId}/profile`, SEC-3; Sara, #95). No criterion and no other screen uses them, and students never see them. | REQ-8 stores them, but no criterion of REQ-46 uses them; SEC-3 shows classmates only name, skills with levels, preferred roles and shared hours (input: Sara). |
| D36 | Phone navigation (360 px) | The app keeps the burger menu with a drawer below 768 px and the sidebar from 768 px. Lina moves the 360 px Figma frames to the burger. | Part 3 section 4.1 described a bottom tab bar, but the SRS only asks that every screen works from 360 px (USE-2), and Part 4 grades screenshots of the real app (question: Safa, Lina; both agreed). |
| D37 | Removing a student from the class list | The removed student is one of the affected students: they also get `request_withdrawn` for each of their withdrawn requests, with the other student's name. Opening it shows the "not available" state, because the project is no longer theirs. Follow-up to #60 in #94 (Sara). | REQ-40 and Create Project 15a: when a student is removed, their requests are withdrawn and the affected students are notified in-app. |
| D38 | Alternatives when only one is found | If the engine finds only one alternative within the time limit, it is kept and the run succeeds. Only when none is found does the run fail with `NO_ALTERNATIVE_FOUND`, keeping the current draft (#86). | Compare Alternatives 3b keeps the best alternatives found so far; REQ-54 covers the case with none. |

## Decided 11 Dec 2026 (posted in the group; objections until Sat 12 Dec, 12:30; no objection)

| # | Topic | Decision | Reason |
|---|---|---|---|
| D13 | Data retention (SEC-5) | A project's data (class list, profile snapshots, teammate requests, team configurations, notifications) is deleted once the grades are final, at the latest at the end of the semester. Student accounts and profiles that belong to no other project are deleted with it. No automatic deletion: Yosr's deletion script first shows what it would delete and deletes only when confirmed; it is run by hand at the instructor's request. The production database is deleted when the hosting stops after the course (D1). Yosr's PR adds the script and a "Data retention" note (Tue 15 Dec; Sara reviews). | SEC-5 (KVKK) keeps personal data only as long as the course needs it but gives no mechanism. A script run by hand, with a preview, cannot delete a project by mistake. |
| D20 | Usability-test participants (USE-3, USE-4) | 10 students outside our team who have never seen Ekip (first decided as students from other teams of our course; widened on 12 Dec, objections until Sun 13 Dec, 22:30); each member brings about two and sends the names privately to Lina and Safa (Mon 14 Dec). Results are recorded by participant number only. Participants use prepared accounts `usability1` ... `usability10` `@std.medipol.edu.tr` without a profile, seeded by Yosr on the test server and put on a test project's class list by Lina and Safa (Wed 16 Dec), so there is no real student data and no verification email. The test runs on Thu 17 Dec. | USE-3 and USE-4 need 10 students and do not limit them to our course; someone who has not seen the system keeps the test fair; prepared accounts keep names, passwords and real profiles out of the test. |
| D39 | Part 3 feedback | Part 3 was graded 14.7 / 15. The context diagram (Fig 2.1) lost 0.25 for missing explicit ports on the system boundary and some relationship labels; the sequence diagrams lost 0.05 for incomplete object labels on some lifelines. Fixed in Part 4: the context diagram is redrawn with a port on the boundary for every connection and a label on every relationship (Anissa; Yosr reviews), and every lifeline of the three sequence diagrams is named `anObject : aClass` (Sequence 1 Anissa, 2 Sara, 3 Liwa). | Given by the course instructor (graded 11 Dec); not a team decision. |

## Decided 15 Dec 2026 (posted in the group; objections until Wed 16 Dec, 20:00)

| # | Topic | Decision | Reason |
|---|---|---|---|
| D14 | Cut list | Nothing is cut now. If the schedule slips, the order of cutting is: (1) Compare Alternative Configurations, (2) CSV upload, (3) copy settings, (4) Turkish for instructor screens. Never cut: privacy rules, publish checks, tests of what is kept. The student Projects list (#122) stays: it is merged and green, so cutting it saves nothing. Checkpoint for Compare Alternatives: if #99 is not merged by Wed 16 Dec, 23:59 and the Compare screen by Fri 18 Dec (G5), Compare Alternatives is cut. | At G4 (Sun 13 Dec) everything on the never-cut list was on main or had a new date; the only item at risk of slipping is Compare Alternatives, which is first in the cut order and has no requirement that the rest of the system depends on. Cutting must be a decision with a date, not an accident (Part 1 plans core features first). |

## Decided 19 Dec 2026 (posted in the group; objections until Sun 20 Dec, 19:00)

| # | Topic | Decision | Reason |
|---|---|---|---|
| D40 | Final schedule | Everything each member still owes (pull requests merged, Part 4 parts, test results, traceability matrix) is finished by Fri 25 Dec, end of day. The release candidate is deployed on Thu 24 Dec, after #154 and #155. Fri 25 Dec: Part 4 screenshots (section 3.3), the browser check and the E2E runs on the deployed app, and the PERF run from 18:00 to 20:00. Until then the release candidate uses the test database, so the PERF accounts never reach production. After the release candidate only bug fixes are merged, no new features. Sat 26 Dec, morning: switch to the production database, then redeploy of fixes, Part 4 assembly and a full demo rehearsal on production. Sun 27 Dec: demo and Part 4 submission (D9). *Changed 22 Dec 2026 (test database until Fri 25 and the PERF time added 24 Dec); first recorded with the release candidate on Sat 26.* | The demo and Part 4 moved to Sun 27 Dec (D9). A fixed end date with two days of buffer leaves time to deploy, assemble and rehearse without changing the app the day before the demo. The screenshots and the checks on the server need the deployed release candidate, so it comes before the Fri 25 deadline. |

## Still open (see the roadmap for dates)

None.
