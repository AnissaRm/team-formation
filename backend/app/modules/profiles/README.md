# Module `profiles`

**Owner: Yosr.** Requirements: REQ-8 – 13.

Live profile, profile versions, project snapshots, lock job.

Files: `router.py` (HTTP only), `schemas.py` (Pydantic request/response models), `service.py` (business rules). No SQL here — use the repositories in `app/db/repositories/`. The endpoint list is in the roadmap's *Shared contracts* tab, section 5, and later in `docs/api/openapi.yaml`.
