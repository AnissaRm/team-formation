"""GenerationRunRepo (D34): start, finish, fail, stale runs, project lock.

Generate Teams 5b one run at a time, REQ-42 importance saved with the run, REQ-48 a failed
run records its error code, Back-End tab step 4 stale runs become failed.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from app.db.models import GenerationRun, Project, User
from app.db.repositories import generation_runs as repo

T0 = datetime(2026, 12, 6, 12, tzinfo=UTC)
HIGH_SKILLS = {
    "requiredSkills": "high",
    "experience": "normal",
    "preferredRoles": "low",
    "sharedHours": "normal",
}


def _project(db_session, email: str = "teacher@medipol.edu.tr") -> Project:
    instructor = User(
        email=email, password_hash="x", full_name="Dr. Teacher", role="instructor", status="active"
    )
    db_session.add(instructor)
    db_session.flush()
    project = Project(
        instructor_id=instructor.id,
        title="Library Booking App",
        course_name="Database Systems",
        min_team_size=4,
        max_team_size=5,
        lock_at=T0 - timedelta(days=1),
        locked_at=T0 - timedelta(days=1),
    )
    db_session.add(project)
    db_session.flush()
    return project


def test_start_inserts_a_running_run_and_saves_importance(db_session):
    project = _project(db_session)
    run = repo.start(db_session, project, kind="generate", now=T0, importance=HIGH_SKILLS)

    assert run is not None
    assert (run.status, run.kind, run.started_at, run.finished_at) == (
        "running",
        "generate",
        T0,
        None,
    )
    db_session.expire_all()
    assert db_session.get(Project, project.id).importance == HIGH_SKILLS
    assert repo.get(db_session, run.id).project_id == project.id


def test_start_without_importance_keeps_the_project_importance(db_session):
    project = _project(db_session)
    project.importance = HIGH_SKILLS
    db_session.flush()
    repo.start(db_session, project, kind="alternatives", now=T0)
    db_session.expire_all()
    assert db_session.get(Project, project.id).importance == HIGH_SKILLS


def test_second_running_run_is_refused(db_session):
    """Generate Teams 5b: one run at a time per project; the session stays usable."""
    project = _project(db_session)
    first = repo.start(db_session, project, kind="generate", now=T0, importance=HIGH_SKILLS)
    assert repo.start(db_session, project, kind="alternatives", now=T0) is None
    assert repo.get(db_session, first.id).status == "running"

    other = _project(db_session, email="other@medipol.edu.tr")
    assert repo.start(db_session, other, kind="generate", now=T0) is not None


def test_finished_run_allows_a_new_one(db_session):
    project = _project(db_session)
    run = repo.start(db_session, project, kind="generate", now=T0)
    repo.mark_succeeded(db_session, run, T0 + timedelta(seconds=40))
    assert (run.status, run.error_code, run.finished_at) == (
        "succeeded",
        None,
        T0 + timedelta(seconds=40),
    )
    assert repo.start(db_session, project, kind="generate", now=T0 + timedelta(minutes=1))


def test_mark_failed_records_the_error_code(db_session):
    project = _project(db_session)
    run = repo.start(db_session, project, kind="generate", now=T0)
    repo.mark_failed(db_session, run, "SOLVER_ERROR", T0 + timedelta(seconds=5))
    db_session.expire_all()
    stored = repo.get(db_session, run.id)
    assert (stored.status, stored.error_code) == ("failed", "SOLVER_ERROR")
    assert stored.finished_at == T0 + timedelta(seconds=5)


def test_fail_stale_only_old_runs(db_session):
    old_project, new_project = _project(db_session), _project(db_session, "b@medipol.edu.tr")
    old = repo.start(db_session, old_project, kind="generate", now=T0 - timedelta(minutes=11))
    new = repo.start(db_session, new_project, kind="generate", now=T0 - timedelta(minutes=2))

    assert repo.fail_stale(db_session, T0, older_than=timedelta(minutes=10)) == [old.id]
    assert (old.status, old.error_code, old.finished_at) == ("failed", "INTERNAL_ERROR", T0)
    assert new.status == "running"


def test_fail_stale_on_start_up_fails_every_running_run(db_session):
    project = _project(db_session)
    run = repo.start(db_session, project, kind="generate", now=T0)
    done = GenerationRun(
        project_id=project.id,
        kind="generate",
        status="succeeded",
        started_at=T0 - timedelta(hours=1),
        finished_at=T0 - timedelta(hours=1),
    )
    db_session.add(done)
    db_session.flush()

    assert repo.fail_stale(db_session, T0) == [run.id]
    assert run.status == "failed"
    assert done.status == "succeeded"


def test_get_project_for_update(db_session):
    project = _project(db_session)
    assert repo.get_project_for_update(db_session, project.id).id == project.id
    assert repo.get_project_for_update(db_session, uuid.uuid4()) is None