"""Lock job demo on the test server (G3, REQ-12, REQ-26). Owner: Yosr.

Creates a project whose lock date is a few minutes away, with four students who saved a
profile, one address without an account, two pending requests and one accepted request.
The server's lock job (every minute) then locks it by itself: snapshots, expired requests
and request_expired notifications. `check` prints what happened.

Usage (from backend/, on the test server's Shell or locally):
    python scripts/demo_lock.py create --minutes 3
    python scripts/demo_lock.py check <project id>

Uses DATABASE_URL. Refuses a database whose name contains "prod". Demo students can log
in with the password printed by `create` to see their notifications.
"""

from __future__ import annotations

import argparse
import sys
import uuid
from datetime import timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # make `app` importable

from sqlalchemy import select  # noqa: E402
from sqlalchemy.engine import make_url  # noqa: E402

from app.core import clock  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.db.models import (  # noqa: E402
    ClassListEntry,
    Notification,
    ProfileSnapshot,
    ProfileVersion,
    Project,
    TeammateRequest,
    User,
)
from app.db.repositories import catalog, profiles, users  # noqa: E402
from app.db.repositories import teammate_requests as requests  # noqa: E402
from app.db.repositories.profiles import ProfileData  # noqa: E402
from app.db.session import get_sessionmaker  # noqa: E402

PASSWORD = "DemoLock2026!"
INSTRUCTOR = ("demo.lock.hoca@medipol.edu.tr", "Demo Hoca")
STUDENTS = [
    ("demo.lock.ayse@std.medipol.edu.tr", "Ayse Demo"),
    ("demo.lock.mehmet@std.medipol.edu.tr", "Mehmet Demo"),
    ("demo.lock.zeynep@std.medipol.edu.tr", "Zeynep Demo"),
    ("demo.lock.ali@std.medipol.edu.tr", "Ali Demo"),
]
NO_ACCOUNT = "demo.lock.noaccount@std.medipol.edu.tr"


def _user(db, email: str, name: str, role: str) -> User:
    user = users.get_by_email(db, email)
    if user is None:
        user = users.create_pending(
            db, email=email, password_hash=hash_password(PASSWORD), full_name=name, role=role
        )
        users.activate(db, user)
    return user


def create(minutes: float) -> uuid.UUID:
    now = clock.now()
    with get_sessionmaker()() as db:
        py, _ = catalog.find_or_create_skill(db, "Python")
        dev, _ = catalog.find_or_create_role(db, "Developer")
        hoca = _user(db, *INSTRUCTOR, "instructor")
        students = [_user(db, email, name, "student") for email, name in STUDENTS]
        for i, s in enumerate(students):
            profiles.save_version(
                db,
                s.id,
                ProfileData(
                    skills={py.id: "intermediate"},
                    role_ids=frozenset({dev.id}),
                    slots=frozenset({8 + i, 9 + i}),
                    has_experience=True,
                ),
                now,
            )
        project = Project(
            instructor_id=hoca.id,
            title=f"Lock demo {now:%H:%M} UTC",
            course_name="Software Engineering",
            min_team_size=2,
            max_team_size=4,
            requests_enabled=True,
            max_links=3,
            lock_at=now + timedelta(minutes=minutes),
        )
        db.add(project)
        db.flush()
        for s in students:
            db.add(ClassListEntry(project_id=project.id, email=s.email, student_id=s.id))
        db.add(ClassListEntry(project_id=project.id, email=NO_ACCOUNT))
        db.flush()
        a, b, c, d = students
        for sender, receiver in ((a, b), (c, d), (a, c)):
            requests.create_pending(
                db, project_id=project.id, sender_id=sender.id, receiver_id=receiver.id, now=now
            )
        accepted = requests.find_open_between(db, project.id, a.id, c.id)
        requests.answer(db, accepted.id, "accepted", now)
        db.commit()
        print(f"project id : {project.id}")
        print(f"lock at    : {project.lock_at:%Y-%m-%d %H:%M:%S} UTC")
        print("requests   : Ayse->Mehmet pending, Zeynep->Ali pending, Ayse->Zeynep accepted")
        print(f"log in as  : {STUDENTS[0][0]} / {PASSWORD}")
        return project.id


def check(project_id: uuid.UUID) -> None:
    with get_sessionmaker()() as db:
        project = db.get(Project, project_id)
        if project is None:
            sys.exit(f"no project {project_id}")
        print(f"now        : {clock.now():%Y-%m-%d %H:%M:%S} UTC")
        print(f"lock at    : {project.lock_at:%Y-%m-%d %H:%M:%S} UTC")
        locked = "not yet" if project.locked_at is None else f"{project.locked_at:%H:%M:%S} UTC"
        print(f"locked at  : {locked}")
        rows = db.execute(
            select(ClassListEntry.email, ProfileSnapshot.taken_at, ProfileVersion.version_no)
            .outerjoin(ProfileSnapshot, ProfileSnapshot.entry_id == ClassListEntry.id)
            .outerjoin(ProfileVersion, ProfileVersion.id == ProfileSnapshot.profile_version_id)
            .where(ClassListEntry.project_id == project_id)
            .order_by(ClassListEntry.email)
        ).all()
        print("snapshots  :")
        for email, taken_at, version_no in rows:
            if taken_at is None:
                print(f"  {email}: none")
            else:
                version = f"version {version_no}" if version_no else "no profile (incomplete)"
                print(f"  {email}: {version}, taken {taken_at:%H:%M:%S}")
        sender = User.__table__.alias("sender")
        receiver = User.__table__.alias("receiver")
        print("requests   :")
        for s, r, status in db.execute(
            select(sender.c.full_name, receiver.c.full_name, TeammateRequest.status)
            .join(sender, sender.c.id == TeammateRequest.sender_id)
            .join(receiver, receiver.c.id == TeammateRequest.receiver_id)
            .where(TeammateRequest.project_id == project_id)
            .order_by(sender.c.full_name)
        ):
            print(f"  {s} -> {r}: {status}")
        print("notified   :")
        for name, kind, payload in db.execute(
            select(User.full_name, Notification.type, Notification.payload)
            .join(User, User.id == Notification.user_id)
            .where(Notification.project_id == project_id)
            .order_by(User.full_name)
        ):
            print(f"  {name}: {kind} {payload}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    make = sub.add_parser("create", help="create a project that locks in a few minutes")
    make.add_argument("--minutes", type=float, default=3)
    look = sub.add_parser("check", help="show snapshots, requests and notifications")
    look.add_argument("project_id", type=uuid.UUID)
    args = parser.parse_args(argv)

    name = make_url(get_settings().database_url).database or ""
    if "prod" in name.lower():
        sys.exit(f"Refusing to write demo data into '{name}' (a production database).")
    if args.command == "create":
        create(args.minutes)
    else:
        check(args.project_id)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
