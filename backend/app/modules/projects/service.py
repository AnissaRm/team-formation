"""Business rules of the `projects` module (REQ-30 - 40). Owner: Sara.

- validate_settings: the REQ-36 check, a pure function (no database, no HTTP).
- create, read and the class list (Sprint 2, gate G2). No SQL here: every query is in
  app/db/repositories/projects.py (decision of 26 Nov).

Still to come (Sprint 3): PATCH rules by state, removing a student, CSV upload; the
"added_to_project" notification once Liwa's notify() is merged (#24); a snapshot for a
student added after the lock date once Yosr's snapshot_for_new_entry is merged.
"""

import re
from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy.orm import Session

from app.core import clock
from app.core.errors import AppError
from app.db.models import Project, User
from app.db.repositories import catalog as catalog_repo
from app.db.repositories import profiles as profile_repo
from app.db.repositories import projects as project_repo
from app.db.repositories.projects import NewProject, RoleReqData, SkillReqData
from app.modules.projects.schemas import (
    AddStudentsResult,
    ClassListEntry,
    CriterionImportance,
    InstructorProjectListItem,
    ProjectCounts,
    ProjectCreate,
    ProjectInstructorView,
    ProjectStudentView,
    RoleRequirement,
    RoleRequirementInput,
    SkillRequirement,
    SkillRequirementInput,
    StudentProjectListItem,
)

# FieldProblem values from docs/api/openapi.yaml
REQUIRED = "REQUIRED"
NOT_IN_LIST = "NOT_IN_LIST"
OUT_OF_RANGE = "OUT_OF_RANGE"
IN_PAST = "IN_PAST"
DUPLICATE = "DUPLICATE"
INVALID_EMAIL = "INVALID_EMAIL"


@dataclass(frozen=True)
class SettingsToCheck:
    """The project settings after a create or an edit, in one shape for both cases."""

    min_team_size: int
    max_team_size: int
    skill_requirements: Sequence[SkillRequirementInput]
    role_requirements: Sequence[RoleRequirementInput]
    requests_enabled: bool
    max_links: int | None
    lock_at: datetime


def validate_settings(
    settings: SettingsToCheck,
    *,
    known_skill_ids: Collection[UUID],
    known_role_ids: Collection[UUID],
    check_lock_at: bool = True,
    now: datetime | None = None,
) -> dict[str, str]:
    """Return {field: FieldProblem} for every problem, or {} when the settings are valid.

    REQ-36: minimum team size larger than the maximum; a skill required by more members than
    the maximum team size; a profile lock date in the past. From the roadmap (Back-End tab,
    Sara): the same check for roles, and a maximum number of links when requests are on.
    REQ-9 / REQ-33: every skill and role must exist in the shared lists, at most once.

    `check_lock_at` is False when an edit does not change the lock date, so that editing an
    open project does not fail on an unchanged date. Every problem is reported at once so the
    form can highlight all of them (REQ-36 "shall highlight the errors").
    """
    problems: dict[str, str] = {}
    current = now if now is not None else clock.now()

    if settings.min_team_size > settings.max_team_size:
        problems["minTeamSize"] = OUT_OF_RANGE
        problems["maxTeamSize"] = OUT_OF_RANGE

    seen_skills: set[UUID] = set()
    for i, req in enumerate(settings.skill_requirements):
        prefix = f"skillRequirements.{i}"
        if req.skill_id not in known_skill_ids:
            problems[f"{prefix}.skillId"] = NOT_IN_LIST
        elif req.skill_id in seen_skills:
            problems[f"{prefix}.skillId"] = DUPLICATE
        seen_skills.add(req.skill_id)
        if req.members_needed > settings.max_team_size:
            problems[f"{prefix}.membersNeeded"] = OUT_OF_RANGE

    seen_roles: set[UUID] = set()
    for i, req in enumerate(settings.role_requirements):
        prefix = f"roleRequirements.{i}"
        if req.role_id not in known_role_ids:
            problems[f"{prefix}.roleId"] = NOT_IN_LIST
        elif req.role_id in seen_roles:
            problems[f"{prefix}.roleId"] = DUPLICATE
        seen_roles.add(req.role_id)
        if req.members_needed > settings.max_team_size:
            problems[f"{prefix}.membersNeeded"] = OUT_OF_RANGE

    if settings.requests_enabled and settings.max_links is None:
        problems["maxLinks"] = REQUIRED

    if check_lock_at and settings.lock_at <= current:
        problems["lockAt"] = IN_PAST

    return problems


# ------------------------------------------------------------------ class-list emails
STUDENT_EMAIL = re.compile(r"^[^@\s]+@std\.medipol\.edu\.tr$")


def normalize_email(raw: str) -> str:
    """REQ-31: trim and lower-case."""
    return raw.strip().lower()


def split_emails(raw: Iterable[str]) -> tuple[list[str], list[str]]:
    """(valid, invalid) for a pasted list. Blank lines are ignored.

    valid: normalized @std.medipol.edu.tr addresses, repeats kept (so duplicates can be
    counted); invalid: the entries as typed, for the AddStudentsResult.invalid list.
    """
    valid: list[str] = []
    invalid: list[str] = []
    for entry in raw:
        email = normalize_email(entry)
        if not email:
            continue
        if STUDENT_EMAIL.fullmatch(email):
            valid.append(email)
        else:
            invalid.append(entry.strip())
    return valid, invalid


# ------------------------------------------------------------------ derived values
def derive_state(project: Project, facts: project_repo.StateFacts) -> str:
    """Contract section 7: published_at set -> published; a run active -> generating;
    a draft exists -> drafted; locked_at set -> locked; else open."""
    if project.published_at is not None:
        return "published"
    if facts.run_active:
        return "generating"
    if facts.has_draft:
        return "drafted"
    if project.locked_at is not None:
        return "locked"
    return "open"


def find_teammates_state(project: Project, now: datetime) -> str:
    """REQ-14 / D13: off when requests are disabled; read_only after the lock date; else open."""
    if not project.requests_enabled:
        return "off"
    if project.locked_at is not None or project.lock_at <= now:
        return "read_only"
    return "open"


def _requirements(db: Session, project_id: UUID):
    skills = [
        SkillRequirement(
            skill_id=r.skill_id, name=r.name, min_level=r.min_level, members_needed=r.members_needed
        )
        for r in project_repo.skill_reqs(db, project_id)
    ]
    roles = [
        RoleRequirement(role_id=r.role_id, name=r.name, members_needed=r.members_needed)
        for r in project_repo.role_reqs(db, project_id)
    ]
    return skills, roles


def _facts(db: Session, project: Project) -> project_repo.StateFacts:
    return project_repo.state_facts(db, [project.id])[project.id]


# ------------------------------------------------------------------ read
def instructor_view(db: Session, project: Project) -> ProjectInstructorView:
    """GET /projects/{id} for the owner instructor (REQ-6)."""
    skills, roles = _requirements(db, project.id)
    c = project_repo.counts(db, project.id)
    return ProjectInstructorView(
        id=project.id,
        title=project.title,
        course_name=project.course_name,
        description=project.description or "",
        min_team_size=project.min_team_size,
        max_team_size=project.max_team_size,
        skill_requirements=skills,
        role_requirements=roles,
        experience_required=project.experience_required,
        min_shared_hours=project.min_shared_hours,
        requests_enabled=project.requests_enabled,
        max_links=project.max_links,
        lock_at=project.lock_at,
        locked_at=project.locked_at,
        published_at=project.published_at,
        state=derive_state(project, _facts(db, project)),
        importance=CriterionImportance.model_validate(project.importance or {}),
        counts=ProjectCounts(
            students=c.students, registered=c.registered, complete_profiles=c.complete_profiles
        ),
        created_at=project.created_at,
    )


def student_view(db: Session, project: Project, now: datetime | None = None) -> ProjectStudentView:
    """GET /projects/{id} for a student on the class list: no settings beyond what SEC-3/4
    allow, plus the requirements for the D25 check."""
    skills, roles = _requirements(db, project.id)
    return ProjectStudentView(
        id=project.id,
        title=project.title,
        course_name=project.course_name,
        description=project.description or "",
        lock_at=project.lock_at,
        state=derive_state(project, _facts(db, project)),
        find_teammates=find_teammates_state(project, now or clock.now()),
        teams_published=project.published_at is not None,
        skill_requirements=skills,
        role_requirements=roles,
    )


def list_for_instructor(db: Session, instructor: User) -> list[InstructorProjectListItem]:
    """GET /projects for an instructor: own projects, newest first (REQ-6)."""
    rows = project_repo.list_for_instructor(db, instructor.id)
    facts = project_repo.state_facts(db, [p.id for p, _ in rows])
    return [
        InstructorProjectListItem(
            id=p.id,
            title=p.title,
            course_name=p.course_name,
            lock_at=p.lock_at,
            state=derive_state(p, facts[p.id]),
            student_count=n,
        )
        for p, n in rows
    ]


def list_for_student(
    db: Session, student: User, now: datetime | None = None
) -> list[StudentProjectListItem]:
    """GET /projects for a student: every project whose class list holds their email
    (REQ-6, REQ-32), nearest lock date first.

    profileComplete: before the lock, the live profile; after it, the project's snapshot.
    """
    now = now or clock.now()
    projects = project_repo.list_for_student(db, student.email)
    facts = project_repo.state_facts(db, [p.id for p in projects])
    current = profile_repo.get_current_version(db, student.id)
    live_complete = bool(current and current.is_complete)
    items = []
    for p in projects:
        if p.locked_at is None:
            complete = live_complete
        else:
            complete = bool(project_repo.snapshot_is_complete(db, p.id, student.email))
        items.append(
            StudentProjectListItem(
                id=p.id,
                title=p.title,
                course_name=p.course_name,
                lock_at=p.lock_at,
                state=derive_state(p, facts[p.id]),
                find_teammates=find_teammates_state(p, now),
                teams_published=p.published_at is not None,
                profile_complete=complete,
            )
        )
    return items


def class_list(db: Session, project: Project) -> list[ClassListEntry]:
    """GET /projects/{id}/class-list (SEC-4: the owner instructor only)."""
    return [
        ClassListEntry(
            id=r.entry_id,
            email=r.email,
            full_name=r.full_name,
            registered=r.registered,
            profile_status=r.profile_status,
            added_at=r.added_at,
        )
        for r in project_repo.class_list(db, project.id)
    ]


# ------------------------------------------------------------------ create
def create_project(
    db: Session, instructor: User, body: ProjectCreate, now: datetime | None = None
) -> Project:
    """POST /projects (REQ-30 - 37, REQ-39, A7).

    Every problem is reported at once as 422 VALIDATION_ERROR: the REQ-36 settings rules,
    unknown skills or roles (REQ-9), and class-list entries that are not student addresses
    (REQ-31) as "emails.<index>": INVALID_EMAIL. Repeated addresses are simply added once.
    """
    problems = validate_settings(
        SettingsToCheck(
            min_team_size=body.min_team_size,
            max_team_size=body.max_team_size,
            skill_requirements=body.skill_requirements,
            role_requirements=body.role_requirements,
            requests_enabled=body.requests_enabled,
            max_links=body.max_links,
            lock_at=body.lock_at,
        ),
        known_skill_ids=catalog_repo.existing_skill_ids(
            db, [r.skill_id for r in body.skill_requirements]
        ),
        known_role_ids=catalog_repo.existing_role_ids(
            db, [r.role_id for r in body.role_requirements]
        ),
        now=now,
    )
    for i, entry in enumerate(body.emails):
        email = normalize_email(entry)
        if email and not STUDENT_EMAIL.fullmatch(email):
            problems[f"emails.{i}"] = INVALID_EMAIL
    if problems:
        raise AppError("VALIDATION_ERROR", 422, fields=problems)

    project = project_repo.create(
        db,
        instructor_id=instructor.id,
        data=NewProject(
            title=body.title.strip(),
            course_name=body.course_name.strip(),
            description=body.description.strip() or None,
            min_team_size=body.min_team_size,
            max_team_size=body.max_team_size,
            lock_at=body.lock_at,
            experience_required=body.experience_required,
            min_shared_hours=body.min_shared_hours,
            requests_enabled=body.requests_enabled,
            max_links=body.max_links if body.requests_enabled else None,
            skill_reqs=[
                SkillReqData(r.skill_id, r.min_level, r.members_needed)
                for r in body.skill_requirements
            ],
            role_reqs=[RoleReqData(r.role_id, r.members_needed) for r in body.role_requirements],
        ),
    )
    valid, _ = split_emails(body.emails)
    _notify_added_to_project(
        db, project, project_repo.add_class_list_entries(db, project.id, valid)
    )
    return project


# ------------------------------------------------------------------ class list
def add_students(db: Session, project: Project, emails: Iterable[str]) -> AddStudentsResult:
    """POST /projects/{id}/class-list, by paste or one address (REQ-31, REQ-39).

    Only @std.medipol.edu.tr addresses are added, each once; addresses already on the
    list, or repeated in the paste, count as duplicates. After publishing the class list is
    frozen (D24): 409 PROJECT_PUBLISHED.
    """
    if project.published_at is not None:
        raise AppError("PROJECT_PUBLISHED", 409)
    valid, invalid = split_emails(emails)
    added = project_repo.add_class_list_entries(db, project.id, valid)
    _notify_added_to_project(db, project, added)
    return AddStudentsResult(added=len(added), duplicates=len(valid) - len(added), invalid=invalid)


def _notify_added_to_project(db: Session, project: Project, entries: Sequence) -> None:
    """REQ-39 / D5: an in-app "added_to_project" notice for each added student who already
    has an account (students without one get it at verification, D11).

    Waiting for Liwa's notify() (#24): this is the one place where it will be called.
    A student added after the lock date also needs Yosr's snapshot_for_new_entry (Wed 2 Dec).
    """
    return None
