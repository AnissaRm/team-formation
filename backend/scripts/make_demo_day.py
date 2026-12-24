"""Create the projects of the live demo (D9, D40). Owner: Yosr.

    A  open: requests on, lock date in 7 days, 8 students with complete profiles
    B  locked: snapshots taken, 12 students, 2 accepted requests, no draft yet
    C  the same as B with a draft already generated (the backup)

All three belong to demo.instructor@medipol.edu.tr. Student S1 is demo.gen001@std.medipol.edu.tr
and is on every class list. Built on make() of make_demo_data.py.

Usage (from backend/, on the server's Shell, after `alembic upgrade head` and
`python scripts/seed.py --no-demo-users`):
    python scripts/make_demo_day.py A B C    # everything
    python scripts/make_demo_day.py B        # a fresh B, after the rehearsal published it

A letter that already exists is replaced: only the demo instructor's project with the same
title is deleted, then created again. The demo students' profiles go back to their first
content. Asks to type DEMO before it writes, and writes all or nothing.

Environment:
    DATABASE_URL        the database to write to
    SEED_DEMO_PASSWORD  password of the demo accounts it creates. Required, and not the default
                        of the other scripts, which is public in the repository. An account that
                        already exists keeps its password.
"""

from __future__ import annotations

import importlib.util
import os
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # make `app` importable

from sqlalchemy import delete, func, select  # noqa: E402
from sqlalchemy.engine import make_url  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.db.models import (  # noqa: E402
    ClassListEntry,
    ProfileSnapshot,
    Project,
    TeamConfiguration,
    User,
)
from app.db.repositories import generation_runs as run_repo  # noqa: E402
from app.db.session import get_sessionmaker  # noqa: E402
from app.modules.generation import service as generation  # noqa: E402
from app.modules.generation.schemas import (  # noqa: E402
    CriterionImportance,
    GenerationRunRequest,
)

SEED = 1  # one seed for all three: the shared students have the same profile everywhere
PUBLIC_PASSWORDS = {"demo-pass-2026", "DemoLock2026!"}  # defaults of the other scripts
TITLES = {
    "A": "Mobile App Project",
    "B": "Web Platform Project",
    "C": "Web Platform Project (backup)",
}
# B and C first: a locked project needs profile versions saved before its lock date.
ORDER = "BCA"


def _demo_data():
    """make_demo_data.py as a module (scripts/ is not a package)."""
    path = Path(__file__).with_name("make_demo_data.py")
    spec = importlib.util.spec_from_file_location("make_demo_data", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class _Inline(generation.JobStarter):
    """Runs the generation job here, in this transaction, instead of in the background."""

    def start(self, session: Session, run_id: uuid.UUID) -> None:
        generation.execute_job(session, run_id, time_limit_s=20)


def _generate_draft(db: Session, project: Project) -> None:
    importance = CriterionImportance.model_validate(project.importance)
    run_id = generation.start_generation(
        db, project, GenerationRunRequest(importance=importance), _Inline()
    )
    run = run_repo.get(db, run_id)
    if run.status != "succeeded":
        raise SystemExit(f"generating the draft of C failed: {run.error_code}. Nothing saved.")


def create(db: Session, letters: set[str], password: str) -> dict[str, Project]:
    """Create (or replace) the asked projects. The caller commits."""
    demo = _demo_data()
    made: dict[str, Project] = {}
    for letter in (x for x in ORDER if x in letters):
        instructor = select(User.id).where(User.email == demo.INSTRUCTOR_EMAIL)
        db.execute(
            delete(Project).where(
                Project.title == TITLES[letter], Project.instructor_id.in_(instructor)
            )
        )
        locked = letter != "A"
        project = demo.make(
            db,
            students=12 if locked else 8,
            unregistered=0,
            seed=SEED,
            password=password,
            requirements=True,
            accepted=2 if locked else 0,
            locked=locked,
        )
        project.title = TITLES[letter]
        project.description = "Work in teams of 4 or 5 students."
        db.flush()
        db.refresh(project)  # load the server defaults (importance)
        if locked:
            _check_snapshots(db, project)
        if letter == "C":
            _generate_draft(db, project)
        made[letter] = project
    return made


def _check_snapshots(db: Session, project: Project) -> None:
    incomplete = db.scalar(
        select(func.count())
        .select_from(ProfileSnapshot)
        .join(ClassListEntry, ClassListEntry.id == ProfileSnapshot.entry_id)
        .where(ClassListEntry.project_id == project.id, ProfileSnapshot.is_complete.is_(False))
    )
    if incomplete:
        raise SystemExit(
            f"{incomplete} students have no profile from before the lock date. Nothing saved."
        )


def main(argv: list[str] | None = None) -> int:
    args = {a.upper() for a in (sys.argv[1:] if argv is None else argv)}
    if not args or not args <= set(TITLES):
        print(__doc__)
        return 2
    password = os.environ.get("SEED_DEMO_PASSWORD", "")
    if len(password) < 8 or password in PUBLIC_PASSWORDS:
        print("Set SEED_DEMO_PASSWORD first: 8+ characters, not a default from the repository.")
        return 2

    print(f"database : {make_url(get_settings().database_url).database or '?'}")
    for letter in sorted(args):
        print(f"  {letter} : {TITLES[letter]}")
    if input("Creates these, replacing the ones that exist. Type DEMO to go on: ") != "DEMO":
        print("nothing changed")
        return 0
    with get_sessionmaker()() as db:
        made = create(db, args, password)
        db.commit()
        for letter, project in sorted(made.items()):
            drafts = db.scalar(
                select(func.count())
                .select_from(TeamConfiguration)
                .where(TeamConfiguration.project_id == project.id)
            )
            state = (
                "locked" if project.locked_at else f"open until {project.lock_at:%d %b %H:%M} UTC"
            )
            print(f"{letter} {project.id}  {state}, draft: {'yes' if drafts else 'no'}")
    print("instructor: demo.instructor@medipol.edu.tr, S1: demo.gen001@std.medipol.edu.tr")
    return 0


if __name__ == "__main__":
    sys.exit(main())
