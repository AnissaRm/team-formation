"""Lock job and snapshots against PostgreSQL (REQ-12, REQ-26). Owner: Yosr."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select, update

from app.core import clock
from app.db.models import (
    ClassListEntry,
    Notification,
    ProfileSnapshot,
    Project,
    TeammateRequest,
    User,
)
from app.db.repositories import catalog, profiles, users
from app.db.repositories import teammate_requests as requests
from app.db.repositories.profiles import ProfileData
from app.modules.profiles import lock_job

LOCK = datetime(2026, 12, 6, 20, 59, tzinfo=UTC)
BEFORE = LOCK - timedelta(days=2)
AFTER = LOCK + timedelta(minutes=1)


def _user(db, email, name, role="student"):
    u = users.create_pending(db, email=email, password_hash="h", full_name=name, role=role)
    users.activate(db, u)
    return u


def _project(db, title="SE project", lock_at=LOCK):
    hoca = db.scalar(select(User).where(User.email == "hoca@medipol.edu.tr"))
    if hoca is None:
        hoca = _user(db, "hoca@medipol.edu.tr", "Hoca", "instructor")
    p = Project(
        instructor_id=hoca.id,
        title=title,
        course_name="SE",
        min_team_size=2,
        max_team_size=4,
        requests_enabled=True,
        max_links=3,
        lock_at=lock_at,
    )
    db.add(p)
    db.flush()
    return p


def _entry(db, project, email, student=None):
    e = ClassListEntry(
        project_id=project.id, email=email, student_id=student.id if student else None
    )
    db.add(e)
    db.flush()
    return e


def _save(db, student, at, slots=(8,)):
    py, _ = catalog.find_or_create_skill(db, "Python")
    dev, _ = catalog.find_or_create_role(db, "Developer")
    version, _ = profiles.save_version(
        db,
        student.id,
        ProfileData(
            skills={py.id: "advanced"},
            role_ids=frozenset({dev.id}),
            slots=frozenset(slots),
            has_experience=True,
        ),
        at,
    )
    return version


def _snap(db, entry):
    return db.get(ProfileSnapshot, entry.id, populate_existing=True)


def _count(db, model, *where):
    return db.scalar(select(func.count()).select_from(model).where(*where))


@pytest.fixture()
def world(db_session):
    """A project with four entries: Ali (saved before and after the lock), Bea (saved only
    after the lock), Can (account, no profile) and an address with no account."""
    db = db_session
    p = _project(db)
    ali = _user(db, "ali@std.medipol.edu.tr", "Ali Kaya")
    bea = _user(db, "bea@std.medipol.edu.tr", "Bea Demir")
    can = _user(db, "can@std.medipol.edu.tr", "Can Ak")
    v1 = _save(db, ali, BEFORE)
    _save(db, ali, AFTER, slots=(9,))
    _save(db, bea, AFTER)
    entries = {
        "ali": _entry(db, p, ali.email, ali),
        "bea": _entry(db, p, bea.email, bea),
        "can": _entry(db, p, can.email, can),
        "nobody": _entry(db, p, "nobody@std.medipol.edu.tr"),
    }
    return db, p, {"ali": ali, "bea": bea, "can": can}, entries, v1


# ------------------------------------------------------------ ensure_locked
def test_before_the_lock_date_nothing_happens(world):
    db, p, _, entries, _ = world
    clock.set_now(LOCK - timedelta(seconds=1))
    assert lock_job.ensure_locked(db, p) is False
    assert p.locked_at is None
    assert _count(db, ProfileSnapshot) == 0


def test_lock_takes_one_snapshot_per_entry_from_before_the_lock_date(world):
    """REQ-12: the version saved before the lock date, not a later one; no version for a
    student who saved only later, has no profile, or has no account (REQ-45)."""
    db, p, _, entries, v1 = world
    clock.set_now(AFTER + timedelta(hours=1))
    assert lock_job.ensure_locked(db, p) is True
    assert p.locked_at == clock.now()

    ali = _snap(db, entries["ali"])
    assert ali.profile_version_id == v1.id and ali.is_complete is True
    assert ali.taken_at == LOCK
    for name in ("bea", "can", "nobody"):
        snap = _snap(db, entries[name])
        assert snap.profile_version_id is None and snap.is_complete is False
        assert snap.taken_at == LOCK


def test_lock_at_exactly_the_lock_date(world):
    db, p, *_ = world
    clock.set_now(LOCK)
    assert lock_job.ensure_locked(db, p) is True


def test_lock_expires_pending_requests_and_notifies_each_sender(world):
    """REQ-26: pending -> expired, accepted kept; only the sender is notified."""
    db, p, s, *_ = world
    pending = requests.create_pending(
        db, project_id=p.id, sender_id=s["ali"].id, receiver_id=s["bea"].id, now=BEFORE
    )
    accepted = requests.create_pending(
        db, project_id=p.id, sender_id=s["can"].id, receiver_id=s["ali"].id, now=BEFORE
    )
    requests.answer(db, accepted.id, "accepted", BEFORE)
    clock.set_now(AFTER)

    lock_job.ensure_locked(db, p)

    db.refresh(pending)
    db.refresh(accepted)
    assert pending.status == "expired" and pending.answered_at == AFTER
    assert accepted.status == "accepted"
    notes = db.scalars(select(Notification)).all()
    assert [(n.user_id, n.type, n.project_id) for n in notes] == [
        (s["ali"].id, "request_expired", p.id)
    ]
    assert notes[0].payload == {"projectTitle": "SE project", "otherStudentName": "Bea Demir"}
    assert notes[0].created_at == AFTER


def test_lock_is_idempotent(world):
    db, p, s, *_ = world
    requests.create_pending(
        db, project_id=p.id, sender_id=s["ali"].id, receiver_id=s["bea"].id, now=BEFORE
    )
    clock.set_now(AFTER)
    assert lock_job.ensure_locked(db, p) is True
    first = p.locked_at
    clock.advance(minutes=5)
    assert lock_job.ensure_locked(db, p) is False
    assert p.locked_at == first
    assert _count(db, ProfileSnapshot) == 4
    assert _count(db, Notification) == 1


def test_stale_project_object_does_not_lock_twice(world):
    """Another process locked the project after this session loaded it: the row is
    re-read under FOR UPDATE, so nothing is done twice."""
    db, p, *_ = world
    clock.set_now(AFTER)
    db.execute(
        update(Project)
        .where(Project.id == p.id)
        .values(locked_at=AFTER)
        .execution_options(synchronize_session=False)
    )
    assert lock_job.ensure_locked(db, p) is False
    assert _count(db, ProfileSnapshot) == 0


def test_lock_with_an_empty_class_list(db_session):
    p = _project(db_session, title="Empty")
    clock.set_now(AFTER)
    assert lock_job.ensure_locked(db_session, p) is True
    assert _count(db_session, ProfileSnapshot) == 0


def test_lock_only_touches_its_own_project(world):
    db, p, s, *_ = world
    other = _project(db, title="Other", lock_at=LOCK + timedelta(days=7))
    _entry(db, other, s["ali"].email, s["ali"])
    req = requests.create_pending(
        db, project_id=other.id, sender_id=s["ali"].id, receiver_id=s["bea"].id, now=BEFORE
    )
    clock.set_now(AFTER)
    lock_job.ensure_locked(db, p)
    db.refresh(req)
    assert req.status == "pending"
    assert other.locked_at is None
    assert _count(db, ProfileSnapshot) == 4


# ---------------------------------------------------- snapshot_for_new_entry
def test_new_entry_before_the_lock_gets_no_snapshot(world):
    db, p, *_ = world
    clock.set_now(BEFORE)
    late = _entry(db, p, "dan@std.medipol.edu.tr")
    assert lock_job.snapshot_for_new_entry(db, late) is None
    assert _snap(db, late) is None


def test_new_entry_after_the_lock_gets_the_live_profile_now(world):
    """REQ-12: a student added after the lock date uses the profile at that moment."""
    db, p, *_ = world
    clock.set_now(AFTER)
    lock_job.ensure_locked(db, p)
    dan = _user(db, "dan@std.medipol.edu.tr", "Dan Er")
    _save(db, dan, BEFORE)
    current = _save(db, dan, AFTER, slots=(10,))
    clock.advance(days=1)
    entry = _entry(db, p, dan.email, dan)

    snap = lock_job.snapshot_for_new_entry(db, entry)

    assert snap.profile_version_id == current.id and snap.is_complete is True
    assert snap.taken_at == clock.now()
    # calling it again changes nothing
    clock.advance(hours=1)
    again = lock_job.snapshot_for_new_entry(db, entry)
    assert again.taken_at == snap.taken_at


def test_new_entry_after_the_lock_without_account(world):
    db, p, *_ = world
    clock.set_now(AFTER)
    lock_job.ensure_locked(db, p)
    entry = _entry(db, p, "eda@std.medipol.edu.tr")
    snap = lock_job.snapshot_for_new_entry(db, entry)
    assert snap.profile_version_id is None and snap.is_complete is False


# ---------------------------------------------------------------- scheduler
def test_lock_due_projects_locks_every_due_project_once(world):
    db, p, *_ = world
    due = _project(db, title="Due too", lock_at=LOCK - timedelta(days=1))
    later = _project(db, title="Later", lock_at=LOCK + timedelta(days=1))
    clock.set_now(AFTER)

    assert sorted(map(str, lock_job.lock_due_projects(db))) == sorted([str(p.id), str(due.id)])
    assert later.locked_at is None
    assert lock_job.lock_due_projects(db) == []


def test_requests_expire_without_anyone_opening_the_project(world):
    """REQ-26 "whether or not anyone opens it": only the clock moves, then the job runs."""
    db, p, s, *_ = world
    req = requests.create_pending(
        db, project_id=p.id, sender_id=s["bea"].id, receiver_id=s["can"].id, now=BEFORE
    )
    clock.set_now(AFTER)
    lock_job.run_lock_job(lambda: db)
    assert db.scalar(select(TeammateRequest.status).where(TeammateRequest.id == req.id)) == (
        "expired"
    )
    assert db.scalar(select(Project.locked_at).where(Project.id == p.id)) == AFTER


def test_one_failing_project_does_not_stop_the_others(world, monkeypatch):
    db, p, *_ = world
    bad = _project(db, title="Bad", lock_at=LOCK - timedelta(days=1))
    real = lock_job.ensure_locked

    def failing(session, project):
        if project.id == bad.id:
            raise RuntimeError("boom")
        return real(session, project)

    monkeypatch.setattr(lock_job, "ensure_locked", failing)
    clock.set_now(AFTER)
    assert lock_job.lock_due_projects(db) == [p.id]
    db.refresh(bad)
    assert bad.locked_at is None


def test_scheduler_runs_the_job_every_minute(monkeypatch):
    calls = []
    monkeypatch.setattr(lock_job, "run_lock_job", lambda: calls.append(1))
    scheduler = lock_job.start_scheduler()
    try:
        assert lock_job.start_scheduler() is scheduler  # started once
        job = scheduler.get_job(lock_job.JOB_ID)
        assert job.trigger.interval == timedelta(minutes=1)
        assert job.max_instances == 1 and job.coalesce is True
    finally:
        lock_job.stop_scheduler()
    assert lock_job._scheduler is None


def test_tests_run_without_the_scheduler(client):
    """conftest sets LOCK_JOB_ENABLED=false, so the app's lifespan starts nothing."""
    assert client.get("/api/v1/health").status_code == 200
    assert lock_job._scheduler is None
