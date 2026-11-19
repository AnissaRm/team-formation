# AI brief — dba

Paste this block first in every AI session (step 1 of "Working with AI assistants" in the roadmap). Fill in the parts in <angle brackets>.

```
I am the database administrator of the Intelligent University Team Formation System
(FastAPI, SQLAlchemy 2, Alembic, PostgreSQL 16). I own backend/app/db and backend/migrations;
I am the only person who writes migrations. The table list, columns and rules are fixed by
our "Shared contracts" document, which I will paste; do not rename tables, columns or enum
values. Requirements come from our SRS (REQ-1..66, SEC-1..7, REL-1..4). Enforce requirements
with database constraints where possible (partial unique indexes, checks). Use UUID keys,
timestamptz, and one transaction per request. When you write a repository function, also
write a pytest test using a fresh test database. If something I ask for needs a column or
table that is not in the contract, tell me instead of adding it.
```
