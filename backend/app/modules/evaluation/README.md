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

Run the focused checks from `backend`:

```shell
python -m pytest tests/unit/test_evaluation.py
python -m ruff check app/modules/evaluation tests/unit/test_evaluation.py
```

HTTP endpoints, translated explanation messages, and configuration summaries
remain separate work. No shared API or domain types are changed here.

Files: `router.py` (HTTP only), `schemas.py` (Pydantic request/response models), `service.py` (business rules). No SQL here — use the repositories in `app/db/repositories/`. The endpoint list is in the roadmap's *Shared contracts* tab, section 5, and later in `docs/api/openapi.yaml`.
