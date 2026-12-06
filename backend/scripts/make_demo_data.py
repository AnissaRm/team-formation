"""Create demo data: N students with random complete profiles, one project and its class list.

Owner: Yosr. Basic version (Sun 22 Nov): Anissa's engine prototype, Sara's engine tests and
Liwa's load test use it. The full version (Fri 27 Nov) adds requirements presets,
teammate requests and a locked project with snapshots.

Usage (from backend/, after `alembic upgrade head` and `python scripts/seed.py`):
    python scripts/make_demo_data.py                       # 30 students, seed 1
    python scripts/make_demo_data.py --students 100 --seed 7 --unregistered 5
    python scripts/make_demo_data.py --students 100 --full # ready for Generate Teams

--full is the same as: --requirements --accepted N/6 --pending N/10 --no-profile N/20
--locked. Each option also works on its own:
    --requirements   3 required skills, 1 preferred role, experience, 2 shared hours
    --accepted K     K accepted teammate requests (pairs the engine should keep together)
    --pending K      K pending requests (expired instead if --locked, like the lock job)
    --no-profile K   K registered students who never saved a profile ("profile incomplete")
    --locked         lock date passed: one snapshot per class-list entry (REQ-12, REQ-13)
No student gets more than max_links (2) open links (REQ-19).

Same --seed gives the same profiles. Students are reused across runs (matched by email);
every run creates a new project. Prints the project id at the end.
Refuses to run with APP_ENV=production.
"""

from __future__ import annotations

import argparse
import os
import random
import sys
from datetime import timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # make `app` importable

from sqlalchemy import create_engine, select  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.core import clock  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.db.models import (  # noqa: E402
    ClassListEntry,
    ProfileSnapshot,
    Project,
    ProjectRoleReq,
    ProjectSkillReq,
    TeammateRequest,
    User,
)
from app.db.repositories import catalog, profiles, users  # noqa: E402
from app.db.repositories.profiles import ProfileData  # noqa: E402

LEVELS = ["beginner", "intermediate", "advanced"]
HOURS = range(8, 22)  # decision D3: 08:00 - 22:00
INSTRUCTOR_EMAIL = "demo.instructor@medipol.edu.tr"
FIRST = [
    "Ayse",
    "Mehmet",
    "Zeynep",
    "Ali",
    "Elif",
    "Can",
    "Ece",
    "Emre",
    "Selin",
    "Deniz",
    "Yusuf",
    "Merve",
    "Burak",
    "Ceren",
    "Kerem",
    "Sena",
    "Omar",
    "Lina",
    "Sara",
    "Amir",
]
LAST = [
    "Yilmaz",
    "Kaya",
    "Demir",
    "Sahin",
    "Celik",
    "Aydin",
    "Ozturk",
    "Arslan",
    "Dogan",
    "Kilic",
    "Aslan",
    "Cetin",
    "Kara",
    "Koc",
    "Kurt",
    "Ozdemir",
    "Polat",
    "Essid",
]


def random_profile(rng: random.Random, skill_ids: list, role_ids: list) -> ProfileData:
    skills = rng.sample(skill_ids, k=min(len(skill_ids), rng.randint(2, 5)))
    roles = rng.sample(role_ids, k=min(len(role_ids), rng.randint(1, 2)))
    # Availability in a few blocks of 2-3 hours, like a real week.
    slots: set[int] = set()
    for _ in range(rng.randint(3, 6)):
        day, start = rng.randrange(7), rng.choice(list(HOURS)[:-2])
        slots.update(day * 24 + h for h in range(start, min(start + rng.randint(2, 3), 22)))
    return ProfileData(
        skills={s: rng.choice(LEVELS) for s in skills},
        role_ids=frozenset(roles),
        slots=frozenset(slots),
        has_experience=rng.random() < 0.4,
    )


def make(
    session: Session,
    *,
    students: int,
    unregistered: int,
    seed: int,
    password: str,
    requirements: bool = False,
    accepted: int = 0,
    pending: int = 0,
    no_profile: int = 0,
    locked: bool = False,
) -> Project:
    rng = random.Random(seed)
    skill_ids = [s.id for s in catalog.list_skills(session)]
    role_ids = [r.id for r in catalog.list_roles(session)]
    if not skill_ids or not role_ids:
        raise SystemExit("The skill and role lists are empty: run `python scripts/seed.py` first.")

    pw_hash = hash_password(password)
    instructor = users.get_by_email(session, INSTRUCTOR_EMAIL)
    if instructor is None:
        instructor = users.create_pending(
            session,
            email=INSTRUCTOR_EMAIL,
            password_hash=pw_hash,
            full_name="Demo Instructor",
            role="instructor",
        )
        users.activate(session, instructor)

    now = clock.now()
    # Profiles of a locked project must be older than the lock date, or no snapshot finds them.
    saved_at = now - timedelta(days=2) if locked else now
    lock_at = now - timedelta(hours=1) if locked else now + timedelta(days=7)
    student_users: list[User] = []
    for i in range(1, students + 1):
        email = f"demo.gen{i:03d}@std.medipol.edu.tr"
        full_name = (
            f"{rng.choice(FIRST)} {rng.choice(LAST)}"  # drawn every run: same seed, same data
        )
        user = users.get_by_email(session, email)
        if user is None:
            user = users.create_pending(
                session, email=email, password_hash=pw_hash, full_name=full_name, role="student"
            )
            users.activate(session, user)
        profile = random_profile(rng, skill_ids, role_ids)  # drawn every run: same seed
        if i <= students - no_profile:
            profiles.save_version(session, user.id, profile, saved_at)
        student_users.append(user)

    project = Project(
        instructor_id=instructor.id,
        title=f"Demo project ({students} students, seed {seed})",
        course_name="Software Engineering",
        description="Generated by make_demo_data.py",
        min_team_size=4,
        max_team_size=5,
        requests_enabled=True,
        max_links=2,
        lock_at=lock_at,
        locked_at=now if locked else None,
        experience_required=requirements,
        min_shared_hours=2 if requirements else 0,
    )
    session.add(project)
    session.flush()
    if requirements:
        _add_requirements(session, rng, project, skill_ids, role_ids)
    for user in student_users:
        session.add(ClassListEntry(project_id=project.id, email=user.email, student_id=user.id))
    for i in range(1, unregistered + 1):  # on the list, no account yet ("profile incomplete")
        session.add(
            ClassListEntry(project_id=project.id, email=f"demo.noaccount{i:03d}@std.medipol.edu.tr")
        )
    session.flush()
    entries = list(
        session.scalars(select(ClassListEntry).where(ClassListEntry.project_id == project.id))
    )
    registered = [u for u in student_users[: students - no_profile]]  # students with a profile
    _add_requests(session, rng, project, registered, accepted, pending, locked, now)
    if locked:
        _take_snapshots(session, project, entries)
    session.flush()
    return project


def _add_requirements(session, rng, project, skill_ids, role_ids) -> None:
    """REQ-33: three required skills (level, members needed) and one preferred role."""
    for skill_id in rng.sample(skill_ids, k=min(3, len(skill_ids))):
        session.add(
            ProjectSkillReq(
                project_id=project.id,
                skill_id=skill_id,
                min_level=rng.choice(LEVELS[:2]),
                members_needed=rng.randint(1, 2),
            )
        )
    session.add(
        ProjectRoleReq(project_id=project.id, team_role_id=rng.choice(role_ids), members_needed=1)
    )


def _add_requests(session, rng, project, students, accepted, pending, locked, now) -> None:
    """Accepted and pending requests between students with a profile; nobody above
    max_links open links (REQ-19), one request per pair (REQ-23). With --locked the pending
    ones are expired, as the lock job would do (REQ-26)."""
    limit = project.max_links or 0
    links = {u.id: 0 for u in students}
    used: set[frozenset] = set()
    wanted = [("accepted", accepted), ("pending", pending)]
    for status, count in wanted:
        tries = 0
        while count > 0 and tries < 50 * (accepted + pending + 1):
            tries += 1
            a, b = rng.sample(students, 2) if len(students) >= 2 else (None, None)
            if a is None:
                break
            pair = frozenset((a.id, b.id))
            if pair in used or links[a.id] >= limit or links[b.id] >= limit:
                continue
            used.add(pair)
            links[a.id] += 1
            links[b.id] += 1
            final = "expired" if (status == "pending" and locked) else status
            session.add(
                TeammateRequest(
                    project_id=project.id,
                    sender_id=a.id,
                    receiver_id=b.id,
                    status=final,
                    answered_at=None if final == "pending" else now,
                )
            )
            count -= 1


def _take_snapshots(session, project, entries) -> None:
    """What the lock job does (REQ-12, REQ-13): each entry gets the latest version saved
    before the lock date; no account or no version means "profile incomplete"."""
    for entry in entries:
        version = (
            profiles.latest_version_before(session, entry.student_id, project.lock_at)
            if entry.student_id
            else None
        )
        session.add(
            ProfileSnapshot(
                entry_id=entry.id,
                profile_version_id=version.id if version else None,
                taken_at=project.lock_at,
                is_complete=bool(version and version.is_complete),
            )
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Create demo students, profiles and a project.")
    parser.add_argument("--students", type=int, default=30)
    parser.add_argument(
        "--unregistered", type=int, default=0, help="class-list emails without an account"
    )
    parser.add_argument(
        "--seed", type=int, default=1, help="random seed (same seed, same profiles)"
    )
    parser.add_argument("--requirements", action="store_true", help="required skills and roles")
    parser.add_argument("--accepted", type=int, default=0, help="accepted teammate requests")
    parser.add_argument("--pending", type=int, default=0, help="pending teammate requests")
    parser.add_argument(
        "--no-profile", type=int, default=0, help="registered students without a saved profile"
    )
    parser.add_argument("--locked", action="store_true", help="lock date passed, snapshots taken")
    parser.add_argument("--full", action="store_true", help="all of the above, sized to --students")
    args = parser.parse_args(argv)
    if args.full:
        args.requirements, args.locked = True, True
        args.accepted = args.accepted or args.students // 6
        args.pending = args.pending or args.students // 10
        args.no_profile = args.no_profile or args.students // 20
    if not 0 <= args.no_profile <= args.students:
        parser.error("--no-profile must be between 0 and --students")

    if os.environ.get("APP_ENV", "").lower() == "production":
        print("Refusing to create demo data with APP_ENV=production.", file=sys.stderr)
        return 2
    url = os.environ.get("DATABASE_URL")
    if not url:
        print("Set DATABASE_URL first.", file=sys.stderr)
        return 2
    password = os.environ.get("SEED_DEMO_PASSWORD", "demo-pass-2026")

    engine = create_engine(url)
    with Session(engine) as session, session.begin():  # all or nothing
        project = make(
            session,
            students=args.students,
            unregistered=args.unregistered,
            seed=args.seed,
            password=password,
            requirements=args.requirements,
            accepted=args.accepted,
            pending=args.pending,
            no_profile=args.no_profile,
            locked=args.locked,
        )
        project_id = project.id
    engine.dispose()
    print(
        f"project {project_id}: {args.students - args.no_profile} students with profiles, "
        f"{args.no_profile} without profile, {args.unregistered} without account; "
        f"requirements={args.requirements}, accepted={args.accepted}, pending={args.pending}, "
        f"locked={args.locked} (password: SEED_DEMO_PASSWORD or the default)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
