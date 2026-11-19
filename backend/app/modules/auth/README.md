# Module `auth`

**Owner: Yosr.** Requirements: REQ-1 – 7.

Register, verify email, log in/out, password reset (Accounts endpoints).

Files: `router.py` (HTTP only), `schemas.py` (Pydantic request/response models), `service.py` (business rules). No SQL here — use the repositories in `app/db/repositories/`. The endpoint list is in the roadmap's *Shared contracts* tab, section 5, and later in `docs/api/openapi.yaml`.
