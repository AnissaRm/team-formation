# Intelligent University Team Formation System — Team 1

Software Engineering project, Fall 2026, Istanbul Medipol University.

The plan, the role tabs and every deadline are in the **team roadmap**:
https://claude.ai/artifact/5qLZLaxKENiNaJQCRFQKgQ

The binding contracts (API, database, folder owners) are in the roadmap's *Shared contracts* tab. After the design freeze (gate G1) the files in this repository are the truth: `docs/api/openapi.yaml`, `backend/app/db/models.py`, `backend/app/domain/types.py`, `docs/decisions.md`.

## Run it locally

You need **Python 3.12** and **Node.js 22** (LTS) and Git.

### Back end (terminal 1)

```bash
cd backend
python -m venv .venv
# Windows:      .venv\Scripts\activate
# macOS/Linux:  source .venv/bin/activate
pip install -e ".[dev]"
uvicorn app.main:app --reload
```

Open http://localhost:8000/api/v1/health — it must show `{"status":"ok"}`. The interactive API page is at http://localhost:8000/docs.

Run the checks the same way CI does:

```bash
ruff check .
pytest
```

### Front end (terminal 2)

```bash
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173 — the page shows **"Back end: ok"** when both parts run. Checks: `npm run lint` and `npm run build`.

## How we work

- Never push to `main`. Create a branch (`feat/<module>-<short-name>`), push it, open a pull request, fill in the template.
- You change only the folders you own (the README inside each folder names its owner). For anything else, ask in the group.

- New library? Ask in the group first. Anissa (back end) or Safa (front end) adds it in a separate pull request.
- Database migrations: Yosr only.
