"""Delete a project's data: the D13 retention rule and the SEC-5 deletion script. Owner: Yosr.

Rule (D13): a project's data is kept for RETENTION_DAYS (180) after its lock date, then
deleted. Deleting the project row removes everything that belongs to it through the
ON DELETE CASCADE foreign keys of migration 0001: class list entries, profile snapshots,
skill and role requirements, teammate requests, generation runs, team configurations,
teams, team members and the project's notifications.

Kept: user accounts, profiles and profile versions. They belong to the student, not to a
project, and the student can change them at any time.

Usage (from backend/, on the server's Shell or locally):
    python scripts/delete_project_data.py expired              # list projects past the rule
    python scripts/delete_project_data.py expired --yes        # delete them
    python scripts/delete_project_data.py project <id>         # show one project's data
    python scripts/delete_project_data.py project <id> --yes   # delete it now (on request)
    python scripts/delete_project_data.py expired --days 30    # another retention period

Without --yes nothing is deleted: the script only prints what would go. Uses DATABASE_URL.
"""

from __future__ import annotations

import argparse
import sys
import uuid
from datetime import timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # make `app` importable

from sqlalchemy import delete, func, select  # noqa: E402
from sqlalchemy.engine import make_url  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.core import clock  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.db.models import (  # noqa: E402
    ClassListEntry,
    Notification,
    Project,
    TeammateRequest,
    TeamConfiguration,
)
from app.db.session import get_sessionmaker  # noqa: E402

RETENTION_DAYS = 180


def expired_projects(db: Session, days: int = RETENTION_DAYS) -> list[Project]:
    """Projects whose lock date is more than `days` days in the past, oldest first."""
    cutoff = clock.now() - timedelta(days=days)
    return list(
        db.scalars(select(Project).where(Project.lock_at < cutoff).order_by(Project.lock_at))
    )


def summary(db: Session, project: Project) -> str:
    def count(model) -> int:
        return db.scalar(
            select(func.count()).select_from(model).where(model.project_id == project.id)
        )

    return (
        f"{project.id}  {project.course_name} / {project.title}  "
        f"lock {project.lock_at:%Y-%m-%d}  "
        f"class list {count(ClassListEntry)}, requests {count(TeammateRequest)}, "
        f"configurations {count(TeamConfiguration)}, notifications {count(Notification)}"
    )


def delete_projects(db: Session, ids: list[uuid.UUID]) -> int:
    """Delete the projects (the cascades remove their data). The caller commits."""
    if not ids:
        return 0
    result = db.execute(delete(Project).where(Project.id.in_(ids)))
    return result.rowcount


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    exp = sub.add_parser("expired", help="projects past the retention period")
    exp.add_argument("--days", type=int, default=RETENTION_DAYS)
    one = sub.add_parser("project", help="one project, by id")
    one.add_argument("project_id", type=uuid.UUID)
    for p in (exp, one):
        p.add_argument("--yes", action="store_true", help="really delete (default: dry run)")
    args = parser.parse_args(argv)

    name = make_url(get_settings().database_url).database or "?"
    with get_sessionmaker()() as db:
        if args.command == "expired":
            if args.days < 0:
                parser.error("--days must be 0 or more")
            projects = expired_projects(db, args.days)
        else:
            project = db.get(Project, args.project_id)
            if project is None:
                print(f"no project {args.project_id} in '{name}'")
                return 1
            projects = [project]

        print(f"database: {name}")
        if not projects:
            print("nothing to delete")
            return 0
        for project in projects:
            print("  " + summary(db, project))
        if not args.yes:
            print(f"dry run: {len(projects)} project(s) would be deleted; add --yes to delete")
            return 0
        deleted = delete_projects(db, [p.id for p in projects])
        db.commit()
        print(f"deleted {deleted} project(s) and their data")
    return 0


if __name__ == "__main__":
    sys.exit(main())
