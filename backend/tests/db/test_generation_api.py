"""Generate Teams through the API: generation runs and GET teams (REQ-41 – 50, D4, D35).

The background job runs inline here (get_job_starter is overridden), so one test goes
POST run -> poll -> GET teams. Normal flow and the alternate flows covered are named in
each test. The engine runs with workers=1 and a 5 s limit on 6 students.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.config import get_settings
from app.core.security import create_session_token
from app.db.models import (
    ClassListEntry,
    GenerationRun,
    Profile,
    ProfileSnapshot,
    ProfileVersion,
    Project,
    ProjectSkillReq,
    Skill,
    TeamConfiguration,
    User,
)
from app.modules.generation import engine, service
from app.modules.generation.router import get_job_starter

NOW = datetime(2026, 12, 6, 12, tzinfo=UTC)
LOCKED = NOW - timedelta(days=1)
IMPORTANCE = {
    "requiredSkills": "high",
    "experience": "normal",
    "preferredRoles": "normal",
    "sharedHours": "low",
}


class InlineStarter(service.JobStarter):
    """Runs the job at once in the test's session (no commit, no thread)."""

    def start(self, session: Session, run_id: uuid.UUID) -> None:
        session.flush()
        service.execute_job(session, run_id, time_limit_s=5, workers=1)


@pytest.fixture(autouse=True)
def _inline_jobs(app):
    app.dependency_overrides[get_job_starter] = InlineStarter
    clock.set_now(NOW)


def _user(db: Session, email: str, role: str, name: str = "Someone") -> User:
    user = User(email=email, password_hash="x", full_name=name, role=role, status="active")
    db.add(user)
    db.flush()
    return user


def _login(client, user: User) -> None:
    client.cookies.set(get_settings().session_cookie_name, create_session_token(user.id, user.password_hash))


def _snapshot(db: Session, entry: ClassListEntry, student: User, skills: dict) -> None:
    """A complete profile version saved before the lock, and the entry's snapshot (REQ-12)."""
    profile = Profile(student_id=student.id, updated_at=LOCKED)
    db.add(profile)
    db.flush()
    version = ProfileVersion(
        profile_id=profile.id,
        version_no=1,
        saved_at=LOCKED - timedelta(days=1),
        has_experience=False,
        skills=[{"skillId": str(k), "level": v} for k, v in skills.items()],
        role_ids=[],
        slots=[14, 15, 38],
        is_complete=True,
    )
    db.add(version)
    db.flush()
    profile.current_version_id = version.id
    db.add(
        ProfileSnapshot(
            entry_id=entry.id, profile_version_id=version.id, taken_at=LOCKED, is_complete=True
        )
    )
    db.flush()


def _project(
    db: Session,
    *,
    students: int = 6,
    sizes: tuple[int, int] = (2, 3),
    lock_at: datetime = LOCKED,
    locked: bool = True,
    with_snapshots: int | None = None,
) -> tuple[User, Project, list[ClassListEntry], Skill]:
    """An instructor's project with `students` entries; the first `with_snapshots`
    (default: all) have an account and a complete snapshot, the others none (D5)."""
    instructor = _user(db, "teacher@medipol.edu.tr", "instructor", "Dr. Teacher")
    python = Skill(name="Python")
    db.add(python)
    project = Project(
        instructor_id=instructor.id,
        title="Library Booking App",
        course_name="Database Systems",
        min_team_size=sizes[0],
        max_team_size=sizes[1],
        lock_at=lock_at,
        locked_at=lock_at if locked else None,
    )
    db.add(project)
    db.flush()
    db.add(
        ProjectSkillReq(
            project_id=project.id, skill_id=python.id, min_level="intermediate", members_needed=1
        )
    )
    entries = []
    for i in range(students):
        entry = ClassListEntry(
            project_id=project.id,
            email=f"s{i}@std.medipol.edu.tr",
            added_at=LOCKED - timedelta(days=3, minutes=-i),
        )
        db.add(entry)
        db.flush()
        if i < (students if with_snapshots is None else with_snapshots):
            student = _user(db, entry.email, "student", f"Student {i}")
            entry.student_id = student.id
            level = "advanced" if i % 3 == 0 else "beginner"
            _snapshot(db, entry, student, {python.id: level})
        entries.append(entry)
    db.flush()
    return instructor, project, entries, python


def _generate(client, project: Project, **extra):
    body = {"importance": IMPORTANCE, **extra}
    return client.post(f"/api/v1/projects/{project.id}/generation-runs", json=body)


# ------------------------------------------------------------------ normal flow
def test_generate_poll_and_get_teams(client, db_session):
    """Normal flow 1-9: run accepted (202), succeeds, the draft has every student once."""
    instructor, project, entries, _ = _project(db_session)
    _login(client, instructor)

    r = _generate(client, project)
    assert r.status_code == 202, r.text
    run_id = r.json()["runId"]

    run = client.get(f"/api/v1/generation-runs/{run_id}").json()
    assert (run["status"], run["kind"], run["errorCode"]) == ("succeeded", "generate", None)
    assert run["finishedAt"] is not None
    db_session.expire_all()
    assert db_session.get(Project, project.id).importance == IMPORTANCE  # REQ-42

    r = client.get(f"/api/v1/projects/{project.id}/teams")
    assert r.status_code == 200, r.text
    teams = r.json()
    assert (teams["kind"], teams["revision"], teams["unplacedEntries"]) == ("draft", 1, [])
    assert [t["number"] for t in teams["teams"]] == [1, 2]  # D4: 6 students, 2-3 -> 2 teams of 3
    placed = [m["entryId"] for t in teams["teams"] for m in t["members"]]
    assert sorted(placed) == sorted(str(e.id) for e in entries)  # every student exactly once
    member = teams["teams"][0]["members"][0]
    assert set(member) == {"entryId", "studentId", "fullName", "email", "profileIncomplete"}
    assert member["fullName"].startswith("Student ") and member["profileIncomplete"] is False
    skill = teams["teams"][0]["evaluation"]["skills"][0]
    assert (skill["name"], skill["minLevel"], skill["membersNeeded"]) == (
        "Python",
        "intermediate",
        1,
    )
    # REQ-44 with "high" skills: two advanced students, so each team covers Python
    assert teams["summary"]["requiredSkills"] == {"covered": 2, "weak": 0, "missing": 0}
    assert teams["summary"]["experience"] is None  # not required by this project
    assert teams["summary"]["sharedHours"] == {"met": 2, "total": 2}
    assert "score" not in r.text.lower()  # REQ-52, REQ-56: no combined score


def test_incomplete_profiles_and_unplaced_students(client, db_session):
    """REQ-45: students without a snapshot are placed and marked; a student added after
    generation is listed as unplaced (publication is then blocked, REQ-63)."""
    instructor, project, entries, _ = _project(db_session, with_snapshots=4)
    _login(client, instructor)
    assert _generate(client, project).status_code == 202

    late = ClassListEntry(project_id=project.id, email="late@std.medipol.edu.tr", added_at=NOW)
    db_session.add(late)
    db_session.flush()
    teams = client.get(f"/api/v1/projects/{project.id}/teams").json()

    incomplete = {
        m["entryId"] for t in teams["teams"] for m in t["members"] if m["profileIncomplete"]
    }
    assert incomplete == {str(entries[4].id), str(entries[5].id)}
    assert teams["summary"]["profileIncompleteCount"] == 2
    assert [m["entryId"] for m in teams["unplacedEntries"]] == [str(late.id)]
    assert teams["unplacedEntries"][0]["fullName"] is None


# ------------------------------------------------------------------ alternate flows
def test_teams_before_any_generation(client, db_session):
    instructor, project, _, _ = _project(db_session)
    _login(client, instructor)
    r = client.get(f"/api/v1/projects/{project.id}/teams")
    assert (r.status_code, r.json()["error"]["code"]) == (409, "NO_DRAFT")


def test_before_the_lock_date_is_not_allowed(client, db_session):
    """REQ-41: teams are generated only after the profile lock date."""
    instructor, project, _, _ = _project(db_session, lock_at=NOW + timedelta(days=2), locked=False)
    _login(client, instructor)
    r = _generate(client, project)
    assert (r.status_code, r.json()["error"]["code"]) == (409, "GENERATION_NOT_ALLOWED")


def test_lock_date_just_passed_locks_first(client, db_session):
    """REQ-12, REQ-26, REQ-41: the lock date passed a minute ago and the lock job has not
    run yet. The POST locks the project first (ensure_locked), so the run uses snapshots:
    the two students with a profile saved before the lock date are complete (D5)."""
    lock_at = NOW - timedelta(minutes=1)
    instructor, project, entries, python = _project(
        db_session, lock_at=lock_at, locked=False, with_snapshots=0
    )
    for i, entry in enumerate(entries[:2]):
        student = _user(db_session, entry.email, "student", f"Student {i}")
        entry.student_id = student.id
        profile = Profile(student_id=student.id, updated_at=LOCKED)
        db_session.add(profile)
        db_session.flush()
        version = ProfileVersion(
            profile_id=profile.id,
            version_no=1,
            saved_at=LOCKED,
            has_experience=False,
            skills=[{"skillId": str(python.id), "level": "advanced"}],
            role_ids=[],
            slots=[14, 15, 38],
            is_complete=True,
        )
        db_session.add(version)
        db_session.flush()
        profile.current_version_id = version.id
    db_session.flush()
    assert db_session.query(ProfileSnapshot).count() == 0
    _login(client, instructor)

    r = _generate(client, project)
    assert r.status_code == 202, r.text
    run = client.get(f"/api/v1/generation-runs/{r.json()['runId']}").json()
    assert run["status"] == "succeeded"
    db_session.expire_all()
    assert db_session.get(Project, project.id).locked_at == NOW
    assert db_session.query(ProfileSnapshot).count() == 6  # one per class-list entry

    teams = client.get(f"/api/v1/projects/{project.id}/teams").json()
    complete = {
        m["entryId"] for t in teams["teams"] for m in t["members"] if not m["profileIncomplete"]
    }
    assert complete == {str(entries[0].id), str(entries[1].id)}


def test_team_size_error_after_the_lock_date_keeps_the_lock(client, db_session):
    """REQ-26, REQ-43, D4 (Sara's review of #50): the lock date passed a minute ago and
    the lock job has not run yet. The POST locks the project, then answers
    TEAM_SIZE_NOT_POSSIBLE (7 students, teams of 4-5). The lock and the snapshots stay,
    and no run is started. Without keep_lock_on_error the request's savepoint is rolled
    back and locked_at is None again."""
    lock_at = NOW - timedelta(minutes=1)
    instructor, project, _, _ = _project(
        db_session, students=7, sizes=(4, 5), lock_at=lock_at, locked=False, with_snapshots=0
    )
    _login(client, instructor)

    r = _generate(client, project)
    assert (r.status_code, r.json()["error"]["code"]) == (409, "TEAM_SIZE_NOT_POSSIBLE")
    assert r.json()["error"]["details"]["students"] == 7
    locked_at = db_session.scalar(select(Project.locked_at).where(Project.id == project.id))
    assert locked_at == NOW
    assert db_session.query(ProfileSnapshot).count() == 7  # one per class-list entry
    assert db_session.query(GenerationRun).count() == 0


def test_after_publication_is_not_allowed(client, db_session):
    instructor, project, _, _ = _project(db_session)
    project.published_at = NOW - timedelta(hours=1)
    db_session.flush()
    _login(client, instructor)
    r = _generate(client, project)
    assert (r.status_code, r.json()["error"]["code"]) == (409, "GENERATION_NOT_ALLOWED")


def test_team_size_not_possible_suggests_ranges(client, db_session):
    """REQ-43, D4: 7 students cannot form teams of 4-5; three ranges that work."""
    instructor, project, _, _ = _project(db_session, students=7, sizes=(4, 5))
    _login(client, instructor)
    r = _generate(client, project)
    error = r.json()["error"]
    assert (r.status_code, error["code"]) == (409, "TEAM_SIZE_NOT_POSSIBLE")
    assert error["details"] == {
        "students": 7,
        "min": 4,
        "max": 5,
        "suggestions": [{"min": 3, "max": 5}, {"min": 4, "max": 7}, {"min": 3, "max": 6}],
    }
    assert db_session.query(GenerationRun).count() == 0  # nothing started


def test_one_run_at_a_time(client, db_session):
    """Generate Teams 5b: a second request while a run is active."""
    instructor, project, _, _ = _project(db_session)
    db_session.add(GenerationRun(project_id=project.id, kind="generate", started_at=NOW))
    db_session.flush()
    _login(client, instructor)
    r = _generate(client, project)
    assert (r.status_code, r.json()["error"]["code"]) == (409, "GENERATION_RUNNING")


def test_a_dead_run_does_not_block_and_is_shown_failed(client, db_session):
    """Step 4: a run "running" for over 10 minutes has died; polling shows it failed."""
    instructor, project, _, _ = _project(db_session)
    dead = GenerationRun(
        project_id=project.id, kind="generate", started_at=NOW - timedelta(minutes=11)
    )
    db_session.add(dead)
    db_session.flush()
    _login(client, instructor)

    run = client.get(f"/api/v1/generation-runs/{dead.id}").json()
    assert (run["status"], run["errorCode"]) == ("failed", "INTERNAL_ERROR")
    assert _generate(client, project).status_code == 202


def test_existing_draft_needs_confirmation(client, db_session):
    """REQ-49: DRAFT_EXISTS first; with confirmReplace the draft is replaced."""
    instructor, project, _, _ = _project(db_session)
    _login(client, instructor)
    assert _generate(client, project).status_code == 202

    r = _generate(client, project)
    assert (r.status_code, r.json()["error"]["code"]) == (409, "DRAFT_EXISTS")
    assert _generate(client, project, confirmReplace=True).status_code == 202
    teams = client.get(f"/api/v1/projects/{project.id}/teams").json()
    assert teams["revision"] == 2  # the old page gets STALE_REVISION (D34)


def test_solver_error_keeps_the_old_draft(client, db_session, monkeypatch):
    """REQ-48: the run fails with SOLVER_ERROR and the existing draft is unchanged."""
    instructor, project, _, _ = _project(db_session)
    _login(client, instructor)
    assert _generate(client, project).status_code == 202
    before = client.get(f"/api/v1/projects/{project.id}/teams").json()

    def broken(*args, **kwargs):
        raise engine.SolverError("solver status MODEL_INVALID")

    monkeypatch.setattr(engine, "generate", broken)
    run_id = _generate(client, project, confirmReplace=True).json()["runId"]
    run = client.get(f"/api/v1/generation-runs/{run_id}").json()
    assert (run["status"], run["errorCode"]) == ("failed", "SOLVER_ERROR")
    after = client.get(f"/api/v1/projects/{project.id}/teams").json()
    assert (after["configurationId"], after["revision"]) == (
        before["configurationId"],
        before["revision"],
    )


def test_unexpected_error_fails_the_run(client, db_session, monkeypatch):
    instructor, project, _, _ = _project(db_session)
    _login(client, instructor)

    def broken(*args, **kwargs):
        raise RuntimeError("boom")

    monkeypatch.setattr(engine, "generate", broken)
    run_id = _generate(client, project).json()["runId"]
    run = client.get(f"/api/v1/generation-runs/{run_id}").json()
    assert (run["status"], run["errorCode"]) == ("failed", "INTERNAL_ERROR")
    assert db_session.query(TeamConfiguration).count() == 0


def test_importance_must_name_all_four_criteria(client, db_session):
    instructor, project, _, _ = _project(db_session)
    _login(client, instructor)
    r = client.post(
        f"/api/v1/projects/{project.id}/generation-runs",
        json={"importance": {"requiredSkills": "high"}},
    )
    assert (r.status_code, r.json()["error"]["code"]) == (422, "VALIDATION_ERROR")


# ------------------------------------------------------------------ access (SEC-2)
def test_other_instructor_and_students_cannot_see_anything(client, db_session):
    instructor, project, entries, _ = _project(db_session)
    _login(client, instructor)
    run_id = _generate(client, project).json()["runId"]

    _login(client, _user(db_session, "other@medipol.edu.tr", "instructor"))
    assert client.get(f"/api/v1/projects/{project.id}/teams").status_code == 404
    assert client.get(f"/api/v1/generation-runs/{run_id}").status_code == 404
    assert _generate(client, project).status_code == 404

    student = db_session.get(User, entries[0].student_id)
    _login(client, student)
    assert client.get(f"/api/v1/projects/{project.id}/teams").status_code == 403
    assert client.get(f"/api/v1/generation-runs/{run_id}").status_code == 403
    assert _generate(client, project).status_code == 403

    client.cookies.clear()
    assert client.get(f"/api/v1/projects/{project.id}/teams").status_code == 401
