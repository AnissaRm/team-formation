# Ekip: Intelligent University Team Formation System

Ekip forms balanced student project teams for university courses. Students keep one reusable profile (skills and levels, experience, availability, preferred roles). Instructors create a project with its class list, team size and required skills. When the lock date passes, the system generates the teams with a constraint solver, explains every placement and shows which required skills are covered, weak or missing. The instructor can compare alternatives, move students and publish the final teams.

Software Engineering course project, Fall 2026, Istanbul Medipol University.

**Live site:** https://tf-web.onrender.com

## Features

- **Reusable student profiles**: skills with proficiency levels, experience, weekly availability and preferred roles.
- **Projects**: team size, required and preferred skills, preferred roles, experience, a class list pasted from the course roster and a lock date.
- **Teammate matching**: before the lock date, students find suggested classmates and send teammate requests; the engine keeps accepted pairs together where it can.
- **Automated team generation**: OR-Tools CP-SAT balances skill coverage, preferred roles, experience and accepted requests.
- **Skill coverage and gap analysis**: every team shows each required skill as Covered, Weak or Missing.
- **Schedule compatibility**: when the project sets a minimum, teams are rewarded for enough shared free hours.
- **Alternative configurations**: generate several arrangements and compare them side by side.
- **Explainable recommendations**: why each student was placed in their team.
- **Instructor review**: move students between teams, regenerate, then publish; students see their team and get notified.
- English and Turkish, desktop and mobile.

## Tech stack

| Part | Technology |
|---|---|
| Back end | Python 3.12, FastAPI, SQLAlchemy, Alembic, OR-Tools CP-SAT |
| Database | PostgreSQL 16 |
| Front end | React 19, TypeScript, Vite, Mantine, TanStack Query, react-i18next |
| Tests | pytest, Vitest with Testing Library and MSW, Playwright |

The front end talks to the back end only through a REST API under `/api/v1`, described in one OpenAPI contract ([docs/api/openapi.yaml](docs/api/openapi.yaml)).

## Run it locally

You need Git, **Python 3.12 or newer**, **Node.js 22** and **PostgreSQL 16**.

### 1. Database

Create a user and a database (any names work; these match the defaults):

```sql
CREATE USER teamformation PASSWORD 'teamformation';
CREATE DATABASE teamformation OWNER teamformation;
```

### 2. Back end (terminal 1)

```bash
cd backend
python -m venv .venv
# Windows:      .venv\Scripts\activate
# macOS/Linux:  source .venv/bin/activate
pip install -e ".[dev]"
```

Set the database connection and a password for the demo accounts, then create the tables and the demo data:

```bash
# macOS/Linux
export DATABASE_URL=postgresql+psycopg://teamformation:teamformation@localhost:5432/teamformation
export SEED_DEMO_PASSWORD=choose-a-password

# Windows PowerShell
$env:DATABASE_URL = 'postgresql+psycopg://teamformation:teamformation@localhost:5432/teamformation'
$env:SEED_DEMO_PASSWORD = 'choose-a-password'

alembic upgrade head
python scripts/seed.py
uvicorn app.main:app --reload
```

`seed.py` adds the skill and role lists and seven demo accounts, all with the password you chose:

| Role | Email |
|---|---|
| Instructor | `demo.instructor@medipol.edu.tr` |
| Students | `demo.student1@std.medipol.edu.tr` … `demo.student6@std.medipol.edu.tr` |

Check http://localhost:8000/api/v1/health: it shows `{"status":"ok"}`. The interactive API documentation is at http://localhost:8000/docs.

Other settings (email over SMTP, secret key, environment) are listed in [.env.example](.env.example). The defaults work for local use, so copy it to `backend/.env` only if you need to change one. Locally no email is sent: to register a new account, start the back end with `EMAIL_OUTBOX_FILE=outbox.jsonl` set and open the verification link written to `backend/outbox.jsonl`. The demo accounts are already verified.

### 3. Front end (terminal 2)

```bash
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173 and log in with a demo account. Requests to `/api` are forwarded to the back end on port 8000.

To try the interface without a back end or database, run `npm run dev:mock` instead: a mock server in the browser answers the API, and its data resets on every page reload.

### Bigger demo data (optional)

```bash
cd backend
python scripts/make_demo_data.py --students 100 --full
```

This adds a project with 100 students whose lock date has passed, ready for **Generate teams**.

## Tests

**Back end** (from `backend/`):

```bash
ruff check .
pytest
```

The database tests need an empty database of their own, which they wipe: set `TEST_DATABASE_URL` (for example `postgresql+psycopg://teamformation:teamformation@localhost:5432/tf_test`). Without it they are skipped. Run `pytest` without a `backend/.env` file, as CI does.

**Front end** (from `frontend/`):

```bash
npm run lint
npm test
npm run build
```

**End-to-end** (Playwright, desktop and mobile sizes): see [e2e/README.md](e2e/README.md).

GitHub Actions runs all three on every pull request.

## Project structure

```
backend/
  app/          FastAPI application: core, database models, team-formation engine, API modules
  migrations/   Alembic database migrations
  scripts/      seed and demo-data scripts
  tests/        unit, API, database and engine tests
frontend/
  src/          React application (features, shared components, API client, EN/TR texts, mocks)
e2e/            Playwright end-to-end tests
docs/           API contract, test plan and reports, traceability matrix, usability results
```

## Documentation

- [API contract (OpenAPI)](docs/api/openapi.yaml)
- [Test plan](docs/test-plan.md) and [traceability matrix](docs/traceability.csv)
- [Engine test report](docs/engine-test-report.md)
- [Usability test results](docs/usability/results.md)
- [Data retention](docs/data-retention.md)

## Team

Team 1: Anissa Rmedi, Safa Kechaou, Yosr Essid, Liwa Belghith, Sara Flahi, Lina Chine.
