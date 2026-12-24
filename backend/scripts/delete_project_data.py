"""Delete a project's data on the instructor's request: D13 / SEC-5. Owner: Yosr.

D13 (docs/decisions.md): a project's data is deleted once the grades are final, at the
latest at the end of the semester. Student accounts and profiles that belong to no other
project are deleted with it. Nothing is deleted automatically: this script first shows what
it would delete and deletes only after you confirm. The production database itself is
deleted when the hosting stops after the course (D1).

What goes:
- the project and, through the ON DELETE CASCADE keys of migration 0001, its class list,
  profile snapshots, skill and role requirements, teammate requests, generation runs, team
  configurations, teams, team members and notifications;
- every student on its class list who is on no other project's class list: the account, the
  profile with all its versions, and the student's tokens, notifications and idempotency keys.
Kept: the instructor's account, other projects, and students who are on another project.

Usage (from backend/, on the server's Shell, with DATABASE_URL set):
    python scripts/delete_project_data.py list            # all projects with their ids
    python scripts/delete_project_data.py <project id>    # preview, then asks to confirm
"""

from __future__ import annotations

import sys
import uuid
from dataclasses import dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # make `app` importable

from sqlalchemy import delete, func, select, text, update  # noqa: E402
from sqlalchemy.engine import make_url  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.db.models import (  # noqa: E402
    AuthToken,
    ClassListEntry,
    IdempotencyKey,
    Notification,
    Profile,
    ProfileVersion,
    Project,
    TeamConfiguration,
    TeammateRequest,
    User,
)
from app.db.session import get_sessionmaker  # noqa: E402

IMMUTABLE_TRIGGER = "trg_profile_versions_immutable"


@dataclass
class Plan:
    project: Project
    class_list: int
    requests: int
    configurations: int
    notifications: int
    students_deleted: list[User]  # on no other project: account and profile go
    students_kept: int  # also on another project: account and profile stay


def plan(db: Session, project_id: uuid.UUID) -> Plan | None:
    """What deleting this project would remove. Changes nothing."""
    project = db.get(Project, project_id)
    if project is None:
        return None

    def count(model) -> int:
        return db.scalar(
            select(func.count()).select_from(model).where(model.project_id == project_id)
        )

    on_list = select(ClassListEntry.student_id).where(
        ClassListEntry.project_id == project_id, ClassListEntry.student_id.is_not(None)
    )
    elsewhere = select(ClassListEntry.student_id).where(
        ClassListEntry.project_id != project_id, ClassListEntry.student_id.is_not(None)
    )
    deleted = list(
        db.scalars(
            select(User)
            .where(User.id.in_(on_list), User.id.not_in(elsewhere), User.role == "student")
            .order_by(User.email)
        )
    )
    total = db.scalar(select(func.count()).select_from(on_list.subquery()))
    return Plan(
        project=project,
        class_list=count(ClassListEntry),
        requests=count(TeammateRequest),
        configurations=count(TeamConfiguration),
        notifications=count(Notification),
        students_deleted=deleted,
        students_kept=total - len(deleted),
    )


def execute(db: Session, p: Plan) -> None:
    """Delete what the plan lists. The caller commits (or rolls back on any error)."""
    student_ids = [u.id for u in p.students_deleted]
    # 1. The project; its data goes through the cascades.
    db.execute(delete(Project).where(Project.id == p.project.id))
    if not student_ids:
        return
    # 2. The students' own rows that point at users (all ON DELETE RESTRICT).
    for model in (AuthToken, Notification, IdempotencyKey):
        db.execute(delete(model).where(model.user_id.in_(student_ids)))
    profile_ids = select(Profile.id).where(Profile.student_id.in_(student_ids))
    db.execute(
        update(Profile).where(Profile.student_id.in_(student_ids)).values(current_version_id=None)
    )
    # 3. Profile versions are immutable (REQ-12); D13 is the one exception. The trigger is
    #    off only inside this transaction: if anything fails, the rollback turns it back on.
    db.execute(text(f"ALTER TABLE profile_versions DISABLE TRIGGER {IMMUTABLE_TRIGGER}"))
    db.execute(delete(ProfileVersion).where(ProfileVersion.profile_id.in_(profile_ids)))
    db.execute(text(f"ALTER TABLE profile_versions ENABLE TRIGGER {IMMUTABLE_TRIGGER}"))
    db.execute(delete(Profile).where(Profile.student_id.in_(student_ids)))
    db.execute(delete(User).where(User.id.in_(student_ids)))


def show(p: Plan) -> None:
    pr = p.project
    print(f"project        : {pr.course_name} / {pr.title}  ({pr.id})")
    published = "yes" if pr.published_at is not None else "no"
    print(f"lock date      : {pr.lock_at:%Y-%m-%d %H:%M} UTC, published: {published}")
    print(
        f"project data   : class list {p.class_list}, requests {p.requests}, "
        f"configurations {p.configurations}, notifications {p.notifications}"
    )
    print(f"students kept  : {p.students_kept} (also on another project)")
    print(f"students deleted (account + profile): {len(p.students_deleted)}")
    for user in p.students_deleted:
        print(f"  {user.email}")


def list_projects(db: Session) -> None:
    rows = db.execute(
        select(Project.id, Project.course_name, Project.title, Project.lock_at, User.email)
        .join(User, User.id == Project.instructor_id)
        .order_by(Project.created_at)
    ).all()
    if not rows:
        print("no projects")
    for pid, course, title, lock_at, instructor in rows:
        print(f"{pid}  {course} / {title}  lock {lock_at:%Y-%m-%d}  instructor {instructor}")


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if len(args) != 1:
        print(__doc__)
        return 2
    name = make_url(get_settings().database_url).database or "?"
    print(f"database       : {name}")
    with get_sessionmaker()() as db:
        if args[0] == "list":
            list_projects(db)
            return 0
        try:
            project_id = uuid.UUID(args[0])
        except ValueError:
            print(f"not a project id: {args[0]}")
            return 2
        p = plan(db, project_id)
        if p is None:
            print(f"no project {project_id}")
            return 1
        show(p)
        answer = input("This cannot be undone. Type DELETE to delete all of the above: ")
        if answer.strip() != "DELETE":
            print("nothing deleted")
            return 0
        # The lists may have changed while the prompt was open. Lock the students shown, so
        # nobody can add them to another project now, then check the list again.
        shown = {u.id for u in p.students_deleted}
        db.execute(select(User.id).where(User.id.in_(shown)).with_for_update())
        current = plan(db, project_id)
        if current is None or {u.id for u in current.students_deleted} != shown:
            print("the student list changed since the preview: nothing deleted, run it again")
            return 1
        execute(db, current)
        db.commit()
        print("deleted")
    return 0


if __name__ == "__main__":
    sys.exit(main())
