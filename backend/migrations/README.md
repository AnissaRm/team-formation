# Migrations

Alembic migrations of the PostgreSQL schema. Apply them from `backend/` with `DATABASE_URL` set:

```bash
alembic upgrade head
```

Never edit a migration that is already on `main`; add a new one.
