# `db`

`models.py` (SQLAlchemy models), `session.py` (engine and session dependency) and
`repositories/` (one repository per aggregate). Services never write SQL themselves.
Migrations are in `backend/migrations/`.
