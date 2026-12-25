# Module `projects`

Requirements: REQ-30 – 40.

Create/edit projects, class list (paste, CSV, single).

Files: `router.py` (HTTP only), `schemas.py` (Pydantic request/response models), `service.py` (business rules). No SQL here — use the repositories in `app/db/repositories/`. The endpoints are described in `docs/api/openapi.yaml`.
