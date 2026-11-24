# Engine test plan

Owner: Sara (tester) · Engine owner: Anissa · Reviewer: Anissa
Version 2 · Sun 22 Nov 2026 · approved by Anissa · Location: `docs/engine-test-plan.md`

## 1. Scope

This plan tests the team formation engine (`generation/engine.py`) on its own, without the database or the API. It answers one question: does `generate()` produce the teams the SRS asks for, fast enough?

| In scope (this plan) | Out of scope (tested elsewhere) |
|---|---|
| `can_split`, `suggest_ranges`, `generate` | State checks before generation: REQ-41, REQ-49 (Liwa, API tests) |
| REQ-43, 44, 45, 47, 48 and PERF-2 at engine level | Saving the draft and what students can see: REQ-50 (Liwa, API tests) |
| Quality of results, measured with Liwa's `evaluate_team` (REQ-46 rules) | The REQ-46 rules themselves (Liwa, evaluator unit tests) |
| `avoid` for alternatives (used by REQ-51 to 54) | Screens and full flows (Safa, E2E tests) |

Tests are written from the SRS, not from the engine code.

## 2. Test setup

- Folder: `backend/tests/engine/` · Tools: pytest and Hypothesis · Runs in CI on every push.
- Input only through the shared types in `domain/types.py` (`StudentInput`, `ProjectSettings`, `Assignment`).
- Results are checked with `evaluate_team` and `summarize` from `evaluation/evaluator.py` (Liwa, due Sun 22 Nov), so the tests and the screens use the same rules.

### Test data generator

`make_students(n, seed, skill_freq, exp_rate, avail_density, incomplete_share)`, shared with Yosr's demo-data script.

| Parameter | Meaning | Default |
|---|---|---|
| `n` | number of students | required |
| `seed` | random seed, so every run is repeatable | 0 |
| `skill_freq` | chance that a student has a given skill, per skill | 0.3 |
| `exp_rate` | share of students with previous project experience | 0.3 |
| `avail_density` | share of the 98 weekly slots (D3: Mon to Sun, 08:00 to 22:00, slot values 8 to 165) a student is free in | 0.25 |
| `incomplete_share` | share of students with `complete=False` | 0.05 |

Levels are drawn evenly from 1 to 3. Availability is generated in blocks (for example, weekday evenings 18:00 to 22:00) so shared slots are realistic and not pure noise. `make_students` only ever produces slot values inside the D3 grid: `slot = day * 24 + hour` with `hour` from 8 to 21, so every value is between 8 and 165; a unit test of the generator checks this.

### Time limits in tests

CP-SAT runs until its time limit, so CI uses short limits:

| Test group | `time_limit_s` | Examples |
|---|---|---|
| Property tests (CI) | 2 | Hypothesis `max_examples=50` |
| Quality scenarios (CI) | 10 | fixed scenarios |
| Benchmark (test server, manual) | 50 (production value) | 20, 60, 100 students × 3 seeds |

## 3. Properties (must hold for every input)

Inputs come from Hypothesis: `n` from 1 to 100, `min` from 2 to 6, `max` from `min` to 8, and random requirements (0 to 4 skills, 0 to 3 roles, experience on or off, 0 to 4 shared hours).

| ID | Property | Requirement | How it is checked |
|---|---|---|---|
| P1 | Every `entry_id` appears in exactly one team. | REQ-44 | Flatten the assignment and compare it with the input as a multiset. |
| P2 | When `can_split` is true, every team size is within `[min, max]` and sizes differ by at most one. | REQ-43, 44 | Check team lengths. |
| P3 | `can_split` is false exactly for the impossible cases, and `n = 0` is always false. | REQ-43 | Compare with a brute-force check over team counts `k`. Fixed case: 7 students, teams of 4 to 5 → false. |
| P4 | `suggest_ranges` returns at most 3 ranges, each with `min ≥ 2` and `can_split` true. | REQ-43 (D4) | Fixed case: 7 students, 4 to 5 → `[(3, 5), (4, 7), (3, 6)]`. |
| P5 | Students with `complete=False` are placed. | REQ-45 | P1 with `incomplete_share` up to 1.0, including all students incomplete. |
| P6 | `generate` returns within `time_limit_s + 5` s and never raises for valid input. | REQ-47, PERF-2 | Wall clock around the call. |
| P7 | Same input and same seed give the same teams. | engine contract, D24 | Run twice with `workers=1` and compare the teams themselves, not only the criterion summary (several workers are not exactly repeatable). |
| P8 | `avoid=[A]` returns a different partition from `A`, with at least `max(2, n/10)` students in a different set of teammates, or raises `NoAlternativeFound` (API code `NO_ALTERNATIVE_FOUND`). | REQ-51 to 54, D24 | Compare teammate sets per student; a fixed case with only one possible partition (for example 4 students, teams of exactly 4) must raise `NoAlternativeFound`. |
| P9 | With a very short limit (`time_limit_s=0.01`) a complete assignment is still returned (greedy fallback). | REQ-47, PERF-2 | P1 and P2 on the result. |

The fixed cases in P3 and P4 are written as plain pytest cases, so they always run, not only when Hypothesis happens to find them.

## 4. Quality scenarios (known best answer)

Each scenario is built by hand so that the best answer is known. The result is evaluated with `evaluate_team`.

| ID | Scenario | Expected | Requirement |
|---|---|---|---|
| S1 | 4 teams; exactly 4 students know Python at Intermediate or above; Python needed by 1 member. | Every team: Python `covered`. | REQ-44, 46a |
| S2 | 4 teams; 4 experienced students; experience required. | Every team: experience `met`; experienced count is 1 in every team. | REQ-44 (spread), 46b |
| S3 | 6 experienced students, 4 teams, experience requirement off. | Experienced counts differ by at most 1 between teams (spread still applies). | REQ-44 |
| S4 | Skills High and hours Low, built so both cannot be met. | Skills `covered`, hours `not_met`. Then swap the importance: hours `met`, skills not all `covered`. | REQ-42, 44 |
| S5 | One accepted pair that costs nothing to keep together. | The pair is in the same team. | REQ-44 |
| S6 | One accepted pair where keeping them together makes a required skill Missing in another team. | The pair is split; no team is `missing` that skill. | REQ-44 (requests never override) |
| S7 | Nobody has the required skill. | Teams are still produced; every team `missing`. No error. | REQ-47 |
| S8 | Some students know the skill, but below the minimum level. | Teams with such a student are `weak`, not `missing` (the engine prefers Weak over Missing). | REQ-46a |
| S9 | Same input with `accepted_pairs` empty (requests turned off). | Still feasible; P1 and P2 hold. | UC-6 flow 7b |
| S10 | Two roles required, one member prefers both. | That member can count toward both roles; roles `met`. | REQ-46c |
| S11 | Shared hours: a group of students free in the same 3 evening slots, minimum 3 hours. | The engine puts them together where it can; those teams have hours `met`. | REQ-46d |
| S12 | 30% incomplete profiles. | All placed and counted for team size; they bring no skills, roles or experience, and are left out of the shared-hours calculation (D5). | REQ-45, D5 |

## 5. Failure paths

| ID | Case | Expected | Requirement |
|---|---|---|---|
| F1 | The solver raises an internal error (mocked). | `generate` raises `SolverError`; nothing else is returned. The API test (Liwa) then checks the old draft is kept. | REQ-48 |
| F2 | No solution found in time. | The greedy assignment is returned (P9). | REQ-47, PERF-2 |
| F3 | `n = 0` (empty class list). | `can_split` false; `generate` is not called by the service. | REQ-43 |

## 6. Performance benchmark (PERF-2)

- Script: Anissa's `scripts/bench_engine.py`, run on the test server (D1: Render Starter, 0.5 CPU, 512 MB) once it is deployed after G2, not in CI.
- Sizes: 20, 60 and 100 students × seeds 1, 2, 3 = 9 runs.
- Settings for every run: teams of 4 to 5; 3 required skills (1 or 2 members each, minimum Intermediate); 2 preferred roles; experience required; minimum 3 shared hours; all importance Normal; 10% of students in accepted pairs.
- Measured: wall time of the whole generation request, and the criterion summary (counts of Covered / Weak / Missing, Met / Not met).
- Pass: every run ≤ 60 s from request to result (50 s solver limit + 10 s for loading and saving).
- Workers: the 100-student case also runs with `workers=1` and `workers=2` next to the default 8, because the server has only half a CPU. The report says which is fastest and which gives the best criterion summary.
- Alternatives: two alternatives for 100 students (`avoid=[draft]`, then `avoid=[draft, alt1]`) within 60 s in total.
- The criterion summary is kept for each engine version, so a weight change that makes results worse is visible.

## 7. Report

`docs/engine-test-report.md`, updated after each engine version:

| Test | Expected | Actual | Time | Pass |
|---|---|---|---|---|

Failures become GitHub issues with the `bug` label and the REQ ID, assigned to Anissa (S1 fixed in 24 h, S2 in the sprint).

## 8. Schedule

| Date | Delivery |
|---|---|
| Sat 21 Nov | This plan, reviewed by Anissa |
| Sun 29 Nov | `make_students`, P1 to P6 and S1, S2, S7 running against the engine prototype (moved to Wed 25 Nov) |
| Mon 30 Nov | First engine test report to Anissa |
| Weekly | Report updated after each engine version |
| Sun 13 Dec | All properties and scenarios green in CI (G4) |
| Wed 16 Dec | PERF-2 benchmark report (20, 60, 100 students) |

## 9. Decisions (answered by Anissa, 22 Nov)

| Question | Decision |
|---|---|
| Incomplete profiles (D5) | Treated as an empty profile: placed and counted for team size, but no skills, roles or experience, and left out of the shared-hours calculation. Used in S12. |
| Determinism (D24) | `generate()` takes `workers` (8 by default). P7 runs with `workers=1` and requires the same teams. |
| No alternative (D24) | `generate` raises `NoAlternativeFound` (API code `NO_ALTERNATIVE_FOUND`). Used in P8. |
| Time budget | 50 s solver limit + 10 s for loading and saving = PERF-2's 60 s. |
| Test server (D1) | Render Starter (0.5 CPU, 512 MB), after G2. The 100-student case is also run with `workers=1` and `workers=2`. |
| Availability grid (D3) | 98 slots per week, Mon to Sun 08:00 to 22:00, slot values 8 to 165. |
