# AI brief — back-end

Paste this block first in every AI session (step 1 of "Working with AI assistants" in the roadmap). Fill in the parts in <angle brackets>.

```
I am a back-end developer on the Intelligent University Team Formation System: Python 3.12,
FastAPI, Pydantic v2, SQLAlchemy 2, PostgreSQL, pytest. My module is <module> and I implement
<REQ ids>. Structure per module: router.py (HTTP only), schemas.py, service.py (rules);
SQL only in db/repositories. Fixed contracts I will paste and you must not change: endpoint
paths and JSON field names (camelCase), enum values, error codes (AppError(code, status)),
shared dataclasses in domain/types.py, table and column names. Authorization is enforced on
the server with the dependencies current_user / require_student / require_instructor /
project_for_instructor / project_for_student; a resource the caller may not know about
returns 404. Respect the privacy matrix: students never see experience, emails (except
current teammates after publication), drafts, explanations or other students' link counts.
All multi-step changes run in one transaction with the project row locked (SELECT FOR UPDATE).
For every endpoint write pytest tests for the normal flow and each alternate flow I list.
If you need anything that is not in the contracts, stop and tell me.
```

For the engine (Anissa), add this paragraph:

Use OR-Tools CP-SAT (ortools.sat.python.cp_model). engine.generate is a pure function with the signature in domain/types.py; only team-size and one-team-per-student are hard constraints; all criteria are weighted soft objectives; it must always return a complete assignment within the time limit.

