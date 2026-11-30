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
its named parameters.

**Display names.** The [OpenAPI contract](../../../../docs/api/openapi.yaml)
requires names in the same `TeamExplanation` response. For a skill item, match
`params.skillId` to `evaluation.skills[].skillId` and read that row's `name`.
For a role item, match `params.roleId` to `evaluation.roles.items[].roleId`
and read its `name`. This also works for a missing skill or unmet role that
nobody on the team lists. The Python evaluator returns IDs. When implementing
the endpoint, the API layer must populate the names from the catalog before
serializing the response.

**Level words.** Use the same lookup as the instructor's project settings
screen, for example `t('instructor.level.' + minLevel)`. Both locales already
define these keys.

| API `minLevel` | Translation key | English | Turkish |
| --- | --- | --- | --- |
| `beginner` | `instructor.level.beginner` | Beginner | Başlangıç |
| `intermediate` | `instructor.level.intermediate` | Intermediate | Orta |
| `advanced` | `instructor.level.advanced` | Advanced | İleri |

**Instructor-only experience.** The explanation endpoint
(`GET /projects/{projectId}/teams/{teamId}/explanation`) must authorize the
project's owning instructor with `project_for_instructor` and check that the
team belongs to that project before building `TeamExplanation`. A student
receives HTTP 403 on this route. The student team endpoint
(`GET /projects/{projectId}/my-team`) must serialize only the `MyTeam` response
and omit experience fields, criterion results and explanation items. This is a
server-side requirement for the endpoint implementation. This PR supplies the
pure evaluator and explanation builder.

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
