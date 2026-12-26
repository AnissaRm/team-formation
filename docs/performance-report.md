# Ekip performance report • PERF-1 and PERF-3

**PERF-3 passed in the live browser check. PERF-1 is pending.**

Liwa Belghith · 25 December 2026 · Istanbul time (UTC+3)

The instructor opened all 20 draft teams in a project with 100 students. The criteria appeared within 5 seconds on every visit. The slowest display took **2,028.9 ms** from the start of the explanation request. PERF-1 requires 100 concurrent student sessions and remains unverified.

## Acceptance criteria

| Requirement | Workload and target | Evidence | Status |
| --- | --- | --- | --- |
| PERF-1, page loads | With 100 concurrent users, at least 95% of page loads complete within 3 seconds. | Browser timings for Projects and My Profile, with API timings for diagnosis | Pending |
| PERF-1, profile saves | With 100 concurrent users, at least 95% of saves complete within 3 seconds. | Timed profile updates that return the changed value and a new version | Pending |
| PERF-3, gap analysis | For a project of up to 100 students, display the results within 5 seconds of the request. | [20 browser observations and HTTP timings](performance/perf3-2026-12-25.csv) | Passed, 20/20 |

Source requirements are in Part 2, Performance. The [test plan](test-plan.md) assigns the load work to Liwa. REQ-55–57 define the explanation view.

## PERF-3 run record

| Field | Observed |
| --- | --- |
| Actual run | 25 Dec 2026, 22:39:18–22:40:07 Istanbul time |
| Deployment | [Ekip on Render](https://tf-web.onrender.com), frontend asset `index-aNwNZQFt.js`. The deployed commit IDs and hosting plan were unconfirmed. |
| Browser | Chrome 148, English, 767 × 735 CSS pixels. The Teams table was already loaded. |
| Project | One matching test project, 100 distinct entries matching the dedicated roster, 20 draft teams. |
| Workload | One signed-in instructor visited each team once, sequentially, before the student load test. |
| Errors | 20 HTTP 200 responses, one explanation request per team. No failed displays or timeouts. |

## Results

| Measurement | Samples | Failures | p95 (ms) | Maximum (ms) | Successful within limit |
| --- | ---: | ---: | ---: | ---: | ---: |
| Projects visible (browser) | — | — | — | — | — |
| My Profile visible (browser) | — | — | — | — | — |
| Save confirmation visible (browser) | — | — | — | — | — |
| GET /projects | — | — | — | — | — |
| GET /profile | — | — | — | — | — |
| PUT /profile | — | — | — | — | — |
| `GET /projects/{id}/teams/{teamId}/explanation` | 20 | 0 | 1,879.30 | 1,988.90 | 20/20 (100%) |
| Gap analysis visible (browser) | 20 | 0 | 1,923.00 | 2,028.90 | 20/20 (100%) |

Dashes indicate unmeasured operations. The PERF-3 verdict uses the maximum time to visible criteria. The HTTP duration and p95 are supplementary measures.

## How PERF-3 was measured

Chrome opened the team links from the Teams table, returning to the list after each observation. Resource Timing supplied the start and duration of the explanation request. The browser checked that the new team's first criterion was visible in the viewport, waited two animation frames, then checked visibility again and counted the rendered criteria. All 20 pages rendered six criteria. This approximates display time. The additional click-to-display column includes the navigation before the request began. Its maximum was 2,043.0 ms.

The [anonymized CSV](performance/perf3-2026-12-25.csv) records one row per team in table order, with timestamps in UTC. The API and display rows describe the same 20 visits. The p95 is the 19th smallest of 20 observations. This was a browser run independent of Locust. It measures one pass through this project.

## Remaining PERF-1 procedure

1. Record the deployed revisions and the test window. Use disposable synthetic accounts. The profile workload writes new versions, so arrange cleanup with the test server owner.
2. Use Locust with 100 distinct students. Start measuring after all 100 are active. Select two Projects reads, two Profile reads and one changed save on average per five tasks. Record the actual counts. The proposed ten-minute run includes ramp-up and setup.
3. During steady load, record browser traces for repeated Projects and My Profile navigation. Start at navigation and stop when the expected content is visible and usable. Keep the page sample counts and timings separate from HTTP samples. Note cache state and the sampling method.
4. For each operation, divide successful completions within 3,000 ms by all attempts, including failures and timeouts. Exclude credentials, session values and personal data from the evidence.
