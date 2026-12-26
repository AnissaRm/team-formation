# Ekip performance report • PERF-1 and PERF-3

**PERF-1 met its target locally. Verification on Render remains pending. PERF-3 passed on Render.**

Liwa Belghith · 25–26 December 2026 · Istanbul time (UTC+3)

## Acceptance criteria

| Requirement | Workload and target | Evidence | Status |
| --- | --- | --- | --- |
| PERF-1, page loads | With 100 concurrent users, at least 95% of page loads complete within 3 seconds. | [48 browser page loads](#perf-1-local-results) | Met locally, deployment check pending |
| PERF-1, profile saves | With 100 concurrent users, at least 95% of saves complete within 3 seconds. | [24 browser confirmations and 709 API saves](#perf-1-local-results) | Met locally, deployment check pending |
| PERF-3, gap analysis | For a project of up to 100 students, display the results within 5 seconds of the request. | [20 browser observations and HTTP timings](performance/perf3-2026-12-25.csv) | Passed, 20/20 |

Source requirements are in Part 2, Performance. The [test plan](test-plan.md) assigns the load work to Liwa. REQ-55–57 define the explanation view.

## PERF-1 local results

On 26 December, all **72 browser observations** and **709 of 709 API saves** finished within 3 seconds under a load of 100 concurrent students. Two of 2,923 API reads failed, one on each read endpoint. Both failures count against the success rates below.

| Measurement | Attempts | Failures | p95 (ms) | Maximum (ms) | Successful within 3 s |
| --- | ---: | ---: | ---: | ---: | ---: |
| Project list visible on Home | 24 | 0 | 514.69 | 1,075.99 | 24/24 (100%) |
| My Profile editable with saved values | 24 | 0 | 743.90 | 1,088.07 | 24/24 (100%) |
| Save confirmation visible | 24 | 0 | 300.88 | 306.65 | 24/24 (100%) |
| `GET /projects` | 1,437 | 1 | 127.81 | 314.20 | 1,436/1,437 (99.93%) |
| `GET /profile` | 1,486 | 1 | 107.32 | 334.29 | 1,485/1,486 (99.93%) |
| `PUT /profile` | 709 | 0 | 154.66 | 401.83 | 709/709 (100%) |

### How PERF-1 was measured

| Field | Observed |
| --- | --- |
| Environment | The frontend, student-facing FastAPI routes, PostgreSQL 18 and load generator ran on the same computer using commit `edd6f44`. The run excluded the team-generation solver because Windows blocked its native library. It did not measure Render infrastructure or network latency. |
| Workload | Locust added five synthetic students per second using preauthenticated test sessions. The run lasted 150 seconds, including 129.6 seconds of measurement after all 100 students were active. Login and setup times were excluded. |
| Browser | A separate student in headless Chrome at 1280 × 850 completed 24 cycles during the load. Each cycle timed Home and My Profile from navigation until usable, then timed a changed save until its confirmation appeared. Browser and API samples are separate. |
| Checks | The database gained 734 profile versions, matching 709 Locust saves, 24 measured browser saves and one preliminary browser save. Locust returned exit code 1 because of the two failed reads. Their causes remain unknown because the temporary log was unavailable. |

Each success rate divides successful operations within 3,000 ms by all attempts for that operation. The p95 uses the nearest rank. Verification on Render remains pending.

## PERF-3 run record

| Field | Observed |
| --- | --- |
| Actual run | 25 Dec 2026, 22:39:18–22:40:07 Istanbul time |
| Deployment | [Ekip on Render](https://tf-web.onrender.com), frontend asset `index-aNwNZQFt.js`. The deployed commit IDs and hosting plan were unconfirmed. |
| Browser | Chrome 148, English, 767 × 735 CSS pixels. The Teams table was already loaded. |
| Project | One matching test project, 100 distinct entries matching the dedicated roster, 20 draft teams. |
| Workload | One signed-in instructor visited each team once, sequentially, before the student load test. |
| Errors | 20 HTTP 200 responses, one explanation request per team. No failed displays or timeouts. |

## PERF-3 results

| Measurement | Samples | Failures | p95 (ms) | Maximum (ms) | Successful within limit |
| --- | ---: | ---: | ---: | ---: | ---: |
| `GET /projects/{id}/teams/{teamId}/explanation` | 20 | 0 | 1,879.30 | 1,988.90 | 20/20 (100%) |
| Gap analysis visible (browser) | 20 | 0 | 1,923.00 | 2,028.90 | 20/20 (100%) |

The PERF-3 verdict uses the maximum time to visible criteria. The HTTP duration and p95 are supplementary measures.

## How PERF-3 was measured

Chrome opened the team links from the Teams table, returning to the list after each observation. Resource Timing supplied the start and duration of the explanation request. The browser checked that the new team's first criterion was visible in the viewport, waited two animation frames, then checked visibility again and counted the rendered criteria. All 20 pages rendered six criteria. This approximates display time. The additional click-to-display column includes the navigation before the request began. Its maximum was 2,043.0 ms.

The [anonymized CSV](performance/perf3-2026-12-25.csv) records one row per team in table order, with timestamps in UTC. The API and display rows describe the same 20 visits. The p95 is the 19th smallest of 20 observations. This was a browser run independent of Locust. It measures one pass through this project.
