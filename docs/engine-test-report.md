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

## Report 1, addition · Sun 6 Dec 2026 · `avoid` (#76)

| Test | Expected | Actual | Time | Pass |
|---|---|---|---|---|
| P8 | `avoid=[draft]` gives at least `max(2, n/10)` students a different set of teammates, P1 and P2 hold, or `NoAlternativeFound`; a second alternative differs from the draft and the first (REQ-51 to 54, D24) | Held for 25 random classes (4 to 30 students, sizes 2 to 6, 0 or 30 % incomplete), teammate sets compared independently of the engine. In a sweep of 41 classes, an alternative was found in 39; the 2 without were one-team classes (4 students), which is correct | 4.2 s | ✅ |
| P8 fixed | 4 students, teams of exactly 4 → `NoAlternativeFound`; 4 students in teams of 2 → exactly 2 alternatives, then `NoAlternativeFound` | As expected | < 0.1 s | ✅ |

## Still to do (plan, section 8)

| Item | When |
|---|---|
| S8, S9, S12, F3 | Next report |
| PERF-2 benchmark on the test server (20, 60, 100 students × 3 seeds; 1, 2 and 8 workers) | Wed 16 Dec |
| All properties and scenarios green in CI | Sun 13 Dec (G4) |
