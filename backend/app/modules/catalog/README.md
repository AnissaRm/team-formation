# Module `catalog`

Requirements: REQ-9, REQ-34.

Shared skill and team-role lists.

Files: `router.py` (HTTP only), `schemas.py` (Pydantic request/response models), `service.py` (business rules). No SQL here — use the repositories in `app/db/repositories/`. The endpoints are described in `docs/api/openapi.yaml`.
