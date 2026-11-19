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
| D15 | UI library | Tailwind CSS + Radix UI (Lina's proposal). Custom components: AvailabilityGrid, StatusBadge, TeamCard, StudentCard. Lock date uses the browser's native date-and-time field. | Tailwind maps directly to the Figma design tokens; Radix gives accessible dialogs, tabs, selects, checkboxes, switches and toasts without imposing a look. |
| D16 | Back-end module ownership | Profiles → Yosr; shared skill/role lists and Find Teammates → Sara; Modify Teams, View Assigned Team and notifications → Liwa (as in the roadmap's Start here tab). | These modules had no owner in Part 1's role descriptions. |
| D18 | Time zone | Dates are stored in UTC and always entered and shown in Istanbul time (Europe/Istanbul). | Simplest for the server and database; users only ever see Istanbul time. |

## Still open (see the roadmap for dates)

D1 hosting, D2 email provider, D8 initial skill and role lists, D9 final delivery date,
D10 Part 2 feedback, D11 notifications for students without an account, D12 accepted links
above a lowered maximum, D13 data retention, D14 cut list, D17 Turkish proofreading,
D20 usability-test participants, D21 working preferences in the instructor view.