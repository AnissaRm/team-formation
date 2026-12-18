# Engine test report

Owner: Sara (tester) · Engine owner: Anissa · Plan: `docs/engine-test-plan.md`

## Report 1 · Thu 3 Dec 2026 · engine v1 (main after #41)

Scope of this report: the generator `make_students`, properties P1 to P6 and scenarios S1, S2 and S7 (test plan, section 8). Tests are in `backend/tests/engine/` (`students.py`, `test_properties.py`, `test_scenarios.py`). They run in CI with the rest of the back-end tests and need no database.

Run: `python -m pytest tests/engine/test_properties.py tests/engine/test_scenarios.py` from `backend`, on a 2-CPU Linux machine, default 8 workers. Property tests use a 2 s limit, scenarios 10 s (plan, section 2). Times are the whole test, including every Hypothesis example.

| Test | Expected | Actual | Time | Pass |
|---|---|---|---|---|
| Generator | Slots only inside the D3 grid (8 to 165); same seed, same students; incomplete students have an empty profile | As expected (200 students, density 0.5; 50 incomplete) | < 0.1 s | ✅ |
| P1 | Every `entry_id` in exactly one team (REQ-44) | Held for 50 random classes (2 to 40 students, sizes 2 to 8, every criterion on, 0 to 100 % incomplete) | 13.0 s (50 runs) | ✅ |
| P2 | Sizes within `[min, max]` and differ by at most one (REQ-43, 44, D4) | Held for the same 50 classes | in P1 | ✅ |
| P3 | `can_split` false exactly for impossible cases; `n = 0` always false (REQ-43) | Same answer as a brute-force check for 500 random cases; 7 students, 4 to 5 → false; `n = 0` false for every range | 0.3 s | ✅ |
| P4 | `suggest_ranges`: at most 3 ranges, each `min ≥ 2` and possible (REQ-43, D4) | Held for 500 random cases, no repeated range; 7 students, 4 to 5 → `[(3, 5), (4, 7), (3, 6)]` | 0.3 s | ✅ |
| P5 | Incomplete profiles are placed (REQ-45, D5) | Placed in all P1 classes with 5, 30 and 100 % incomplete; a class of 23 all incomplete gets 5 teams of 4 to 5 | < 0.1 s | ✅ |
| P6 | Returns within `time_limit_s + 5` s and never raises (REQ-47, PERF-2) | No exception in any run; every run under 7 s; 100 students with every criterion on: 2.1 s with the 2 s limit | 2.2 s | ✅ |
| S1 | 4 Python students (Intermediate+), 4 teams → Python `covered` in every team (REQ-44, 46a) | Every team `covered`, exactly 1 qualified member each | < 0.1 s | ✅ |
| S2 | 4 experienced students, experience required → `met` in every team, 1 each (REQ-44, 46b) | Every team `met`, experienced count `[1, 1, 1, 1]` | < 0.1 s | ✅ |
| S7 | Nobody has the required skill → teams still made, every team `missing`, no error (REQ-47) | 5 teams of sizes 5, 5, 4, 4, 4, all `missing`, size status `ok` | < 0.1 s | ✅ |

**Result: 11 tests, 11 passed. No bugs found, so no issues opened.**

Already covered by Anissa's `test_generate_v1.py`: S3, S4, S5, S6, S10, S11, P7, P9 and F1 (with S2 also there, without random noise).

## Report 2 · Sun 6 Dec 2026 · `avoid` (#76) and the remaining scenarios

| Test | Expected | Actual | Time | Pass |
|---|---|---|---|---|
| P8 | `avoid=[draft]` gives at least `max(2, n/10)` students a different set of teammates, P1 and P2 hold, or `NoAlternativeFound`; a second alternative differs from the draft and the first (REQ-51 to 54, D24) | Held for 25 random classes (4 to 30 students, sizes 2 to 6, 0 or 30 % incomplete), teammate sets compared independently of the engine. In a sweep of 41 classes, an alternative was found in 39; the 2 without were one-team classes (4 students), which is correct | 4.2 s | ✅ |
| P8 fixed | 4 students, teams of exactly 4 → `NoAlternativeFound`; 4 students in teams of 2 → exactly 2 alternatives, then `NoAlternativeFound` | As expected | < 0.1 s | ✅ |
| S8 | Python only at Beginner (4 students), Intermediate required, 4 teams → every team `weak`, none `missing` (REQ-46a) | Every team `weak`, 1 student with Python each | < 0.1 s | ✅ |
| S9 | Same class with and without the accepted pair (requests off, flow 7b) → feasible, P1 and P2 hold | Both complete, sizes 5, 5, 5, 4, 4 | 0.3 s | ✅ |
| S12 | 30 % incomplete profiles → all placed and counted for size; they bring no skills, roles or experience and are left out of the shared hours (REQ-45, D5) | All placed; every team's counts equal those of its complete members alone; incomplete count matches | 0.1 s | ✅ |
| F3 | Empty class list → `can_split` false for every range; `generate` refuses it (REQ-43) | `can_split(0, …)` false; `generate([])` raises `ValueError` (the service answers TEAM_SIZE_NOT_POSSIBLE first, #50) | < 0.1 s | ✅ |

**Result: every property (P1 to P9) and every scenario (S1 to S12, F1 to F3) of the plan now has a test, with Anissa's `test_generate_v1.py` and `test_generate_avoid.py`. All 53 engine tests pass. No bugs found.**

## Report 3 · Thu 10 Dec 2026 · PERF-2 on the test server (run of Wed 9 Dec)

Run by Yosr on the test server (tf-api on Render, 0.5 CPU / 512 MB, main at `b4a4cbf`), 9 Dec 2026, 14:13 UTC: `python scripts/bench_engine.py --table` (plan, section 6). Settings for every run: teams of 4 to 5; 3 required skills (1 or 2 members each, minimum Intermediate); 2 preferred roles; experience required; minimum 3 shared hours; all importance Normal; 10 % of students in accepted pairs. Time is the engine only, with the 50 s solver limit (PERF-2: whole request ≤ 60 s = 50 s solver + 10 s loading and saving).

| Students | Seed | Workers | Time (s) | Teams | Each placed once | Skills C/W/M | Experience met | Experienced per team | Roles met | Hours met | Pairs together | Incomplete |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 20 | 1 | 8 | 0.4 | 4 | PASS | 8/4/0 | 4/4 | 1-2 | 2/4 | 4/4 | 0/1 | 1 |
| 20 | 2 | 8 | 0.2 | 4 | PASS | 9/2/1 | 4/4 | 1-1 | 2/4 | 4/4 | 1/1 | 2 |
| 20 | 3 | 8 | 0.2 | 4 | PASS | 9/3/0 | 4/4 | 1-1 | 4/4 | 4/4 | 1/1 | 1 |
| 60 | 1 | 8 | 41.0 | 12 | PASS | 25/9/2 | 12/12 | 1-2 | 12/12 | 12/12 | 2/3 | 3 |
| 60 | 2 | 8 | 21.3 | 12 | PASS | 30/6/0 | 12/12 | 1-2 | 10/12 | 12/12 | 2/3 | 2 |
| 60 | 3 | 8 | 15.7 | 12 | PASS | 31/5/0 | 12/12 | 1-2 | 12/12 | 12/12 | 3/3 | 1 |
| 100 | 1 | 8 | 50.3 | 20 | PASS | 45/15/0 | 20/20 | 1-2 | 20/20 | 20/20 | 4/5 | 5 |
| 100 | 2 | 8 | 50.3 | 20 | PASS | 50/10/0 | 20/20 | 1-2 | 17/20 | 20/20 | 3/5 | 2 |
| 100 | 3 | 8 | 28.3 | 20 | PASS | 52/8/0 | 20/20 | 1-2 | 20/20 | 20/20 | 4/5 | 2 |
| 100 | 1 | 1 | 24.6 | 20 | PASS | 38/16/6 | 20/20 | 1-2 | 20/20 | 16/20 | 2/5 | 5 |
| 100 | 2 | 1 | 19.1 | 20 | PASS | 47/9/4 | 20/20 | 1-2 | 15/20 | 16/20 | 0/5 | 2 |
| 100 | 3 | 1 | 23.1 | 20 | PASS | 49/9/2 | 20/20 | 1-2 | 19/20 | 20/20 | 2/5 | 2 |
| 100 | 1 | 2 | 50.3 | 20 | PASS | 45/15/0 | 20/20 | 1-2 | 20/20 | 20/20 | 5/5 | 5 |
| 100 | 2 | 2 | 50.2 | 20 | PASS | 50/10/0 | 20/20 | 1-2 | 17/20 | 20/20 | 5/5 | 2 |
| 100 | 3 | 2 | 50.3 | 20 | PASS | 52/8/0 | 20/20 | 1-2 | 20/20 | 20/20 | 4/5 | 2 |

**Result: all 15 runs PASS (every student placed exactly once, D4 sizes). Slowest run 50.3 s, which is the 50 s solver limit, so the engine part of PERF-2 holds on the 0.5-CPU server.**

What it shows (agreed with Anissa, 9 Dec):
- 20 and 60 students finish well under the limit; 100 students reach it with 8 and 2 workers.
- At 100 students, 8 workers gives the best teams: 0 missing required skills in all three seeds. 1 worker is faster (19 to 25 s) but weaker: 2 to 6 missing skills and fewer teams with the shared hours met. 2 workers gives teams of the same quality as 8 on all three seeds (45/15/0, 50/10/0, 52/8/0 skills; same experience, roles and hours), but always uses the full 50 s.
- So `ENGINE_WORKERS` stays 8 (D24); no change.
- The whole request (load snapshots, solve, save the draft) was timed by hand in the G3 pass (Sara, Tue 15 Dec 2026, 21:02, test server at main `230c9d9`): 2 students, 1 team, about 1 to 2 s from clicking Generate teams to the draft on screen. This shows the full path works on the server; it does not measure 100 students. For PERF-2 at 100 students, the engine alone takes up to 50.3 s (table above), which leaves under 10 s for loading and saving, so the whole request is not yet measured at that size.

### Notes from Anissa's review of report 2

- F2 (no solution found in time → the greedy assignment) is covered by `test_generate_v1.py::test_p9_very_short_limit_still_gives_complete_teams` (0.01 s limit, complete teams of the right sizes), and with `avoid` by `test_generate_avoid.py::test_very_short_limit_never_returns_the_same_teams`. With F1 (`test_f1_solver_failure_raises_solver_error`) and F3 (`test_f3_empty_class_list`), every failure case has a named test.
- S9 is Generate Teams flow 7b ("Teammate requests turned off: no teammate pairs are used"), not Find Teammates 7b. The test's docstring is corrected.

## Still to do (plan, section 8)

| Item | When |
|---|---|
| The whole generation request time on the test server with 100 students (G3 only tried 2) | To agree with Anissa and Yosr |
| All properties and scenarios green in CI | Sun 13 Dec (G4) |
