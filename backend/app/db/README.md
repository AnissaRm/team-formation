# `db` — Owner: Yosr

`models.py` (SQLAlchemy models), `session.py` (engine and session dependency) and
`repositories/` (one repository per aggregate). Services never write SQL themselves.
Only Yosr adds migrations (in `backend/migrations/`).
