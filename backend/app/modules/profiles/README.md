# Module `profiles`

Requirements: REQ-8 – 13.

Live profile, profile versions, project snapshots, lock job.

Files: `router.py` (HTTP only), `schemas.py` (Pydantic request/response models), `service.py` (business rules). No SQL here — use the repositories in `app/db/repositories/`. The endpoints are described in `docs/api/openapi.yaml`.
