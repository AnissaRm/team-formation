# Module `evaluation`

**Owner: Liwa.** Requirements: REQ-46, REQ-55 – 57.

Evaluator (the REQ-46 rules) and explanations.

`service.evaluate_team(members: Sequence[StudentInput], settings: ProjectSettings)
-> TeamEvaluation` implements the SRS REQ-46 rules using the existing domain types.
The two-argument interface follows Part 3's `evaluateTeam(members, settings)`.
It is pure: callers load the project's snapshots and supply validated, unique
members; the evaluator does not read the database or change assignments.

Incomplete profiles count toward size, contribute no skills/roles/experience,
and are excluded from shared availability (D5). With no complete profiles,
shared availability is empty. Shared hours are `met` when hours >= the minimum,
including a zero minimum. Unconfigured experience and roles are `not_applicable`.
Size violations and unmet criteria are returned as statuses, not exceptions.

## Configuration summary (REQ-52)

`service.summarize(teams, settings)` takes the member snapshots grouped by team
for one configuration. Each entry belongs to one team. Call it once for the
draft and once for each alternative. `required_skills` counts one result per team
per required skill. For example, two teams and three requirements yield six
results split among covered, weak and missing. Experience, preferred roles and
shared hours count teams meeting the criterion out of all teams. A team meets
preferred roles only when it meets every configured role. Disabled experience
and empty role requirements return `None`. The incomplete-profile count spans
all teams. An empty configuration yields zero counts for configured criteria.

## Explanation keys for English and Turkish (REQ-55–57)

Use `service.explanation_items(evaluation)` for the instructor's
`TeamExplanation.items`, passing the same `evaluate_team(members, settings)`
result as the response's evaluation. Each item contains a translation key and
its named parameters. Resolve `skillId` and `roleId` to their display names
from the evaluation. Translate `minLevel` as a level token
(`beginner`, `intermediate`, `advanced`).

| Exact key | Example `params` |
| --- | --- |
| `explanation.skill.covered` | `{"skillId":"00000000-0000-0000-0000-000000000064","minLevel":"intermediate","membersNeeded":2,"membersQualified":2,"membersWithSkill":3}` |
| `explanation.skill.weak` | `{"skillId":"00000000-0000-0000-0000-000000000064","minLevel":"intermediate","membersNeeded":2,"membersQualified":1,"membersWithSkill":2}` |
| `explanation.skill.missing` | `{"skillId":"00000000-0000-0000-0000-000000000064","minLevel":"intermediate","membersNeeded":2,"membersQualified":0,"membersWithSkill":0}` |
| `explanation.experience.met` | `{"experiencedCount":1}` |
| `explanation.experience.not_met` | `{"experiencedCount":0}` |
| `explanation.role.met` | `{"roleId":"00000000-0000-0000-0000-0000000000c8","membersNeeded":2,"membersWithRole":2}` |
| `explanation.role.not_met` | `{"roleId":"00000000-0000-0000-0000-0000000000c8","membersNeeded":2,"membersWithRole":1}` |
| `explanation.sharedHours.met` | `{"hours":4,"minimum":3}` |
| `explanation.sharedHours.not_met` | `{"hours":2,"minimum":3}` |
| `explanation.profile.incomplete` | `{"count":1}` |

Items appear in the order shown by criterion, with skills and roles in project
order. Disabled experience and unconfigured skills or roles produce no items.
Shared hours always include both the observed hours and the minimum. The profile
item appears only when a team has incomplete snapshots.

## Focused checks

Run from `backend`:

```shell
python -m pytest tests/unit/test_evaluation.py
python -m ruff check app/modules/evaluation tests/unit/test_evaluation.py
```

Files: `router.py` (HTTP only), `schemas.py` (Pydantic request/response models), `service.py` (business rules). No SQL here — use the repositories in `app/db/repositories/`. The endpoint list is in the roadmap's *Shared contracts* tab, section 5, and later in `docs/api/openapi.yaml`.
