"""Business rules of the `projects` module (REQ-30 - 40). Owner: Sara.

- validate_settings: the REQ-36 check, a pure function (no database, no HTTP).
- create, read and the class list (Sprint 2, gate G2). No SQL here: every query is in
  app/db/repositories/projects.py (decision of 26 Nov).

Still to come (Sprint 3): PATCH rules by state, removing a student, CSV upload; the
"added_to_project" notification once Liwa's notify() is merged (#24); a snapshot for a
student added after the lock date once Yosr's snapshot_for_new_entry is merged.
"""

import csv
import io
import re
from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy.orm import Session

from app.core import clock
from app.core.errors import AppError, not_found
from app.db.models import Project, User
from app.db.repositories import catalog as catalog_repo
from app.db.repositories import configurations as config_repo
from app.db.repositories import lock as lock_repo
from app.db.repositories import profiles as profile_repo
from app.db.repositories import projects as project_repo
from app.db.repositories import teammate_requests as request_repo
from app.db.repositories import users as user_repo
from app.db.repositories.projects import NewProject, RoleReqData, SkillReqData
from app.db.repositories.teammate_requests import ChangedRequest
from app.modules.notifications.service import notify
from app.modules.profiles.lock_job import snapshot_for_new_entry
from app.modules.projects.locking import lock_if_due
from app.modules.projects.schemas import (
    AddStudentsResult,
    ClassListEntry,
    CriterionImportance,
    InstructorProjectListItem,
    ProjectCounts,
    ProjectCreate,
    ProjectInstructorView,
    ProjectStudentView,
    ProjectUpdate,
    RoleRequirement,
    RoleRequirementInput,
    SkillLevelOut,
    SkillRequirement,
    SkillRequirementInput,
    StudentFullProfile,
    StudentProjectListItem,
    TeamRoleOut,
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
            title=body.title,
            course_name=body.course_name,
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
    frozen: 409 PROJECT_PUBLISHED. A student added after the lock date gets a snapshot of
    their profile at that moment (REQ-12, Create Project flow 15a).
    """
    lock_if_due(db, project)
    if project.published_at is not None:
        raise AppError("PROJECT_PUBLISHED", 409)
    valid, invalid = split_emails(emails)
    added = project_repo.add_class_list_entries(db, project.id, valid)
    if added:  # D34: they are unplaced in an existing draft, so its revision goes up
        config_repo.bump_draft_revision(db, project.id)
    for entry in added:
        snapshot_for_new_entry(db, entry)
    _notify_added_to_project(db, project, added)
    return AddStudentsResult(added=len(added), duplicates=len(valid) - len(added), invalid=invalid)


MAX_CSV_BYTES = 1_000_000  # a class list is a few kilobytes; anything far larger is not one


def read_csv_emails(data: bytes) -> list[str]:
    """The addresses of an uploaded class-list file (REQ-31, Create Project flow 4a).

    The column named "email" (any case) if the first row has one, otherwise the first
    column. Comma, semicolon (Excel with Turkish settings) and tab are all read. Anything
    that is not a readable text table, including a broken quote anywhere in the file,
    raises 422 CSV_UNREADABLE before any address is added.
    """
    unreadable = AppError("CSV_UNREADABLE", 422)
    if not data or len(data) > MAX_CSV_BYTES:
        raise unreadable
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise unreadable from None
    if "\x00" in text:
        raise unreadable
    try:
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel  # one column: no delimiter to find
    try:
        # strict: a quote that is never closed is an error, not the rest of the file
        # read as one cell (Liwa's review of #60, Create Project flow 4a).
        reader = csv.reader(io.StringIO(text), dialect, strict=True)
        rows = [r for r in reader if any(c.strip() for c in r)]
    except csv.Error:
        raise unreadable from None
    if not rows:
        raise unreadable
    header = [cell.strip().lower() for cell in rows[0]]
    if "email" in header:
        column, rows = header.index("email"), rows[1:]
    else:
        column = 0
    return [row[column] if len(row) > column else "" for row in rows]


def add_students_from_csv(db: Session, project: Project, data: bytes) -> AddStudentsResult:
    """POST /projects/{id}/class-list/csv: the same rules and result as a paste (REQ-31)."""
    return add_students(db, project, read_csv_emails(data))


def remove_student(db: Session, project: Project, entry_id: UUID) -> None:
    """DELETE /projects/{id}/class-list/{entryId} (REQ-38, REQ-40, flow 15a).

    Until publication. All of the student's pending and accepted requests are withdrawn,
    and both students of each request are notified (request_withdrawn, with the other
    student's name), the removed student included: REQ-40 "the affected Students shall be
    notified in-app", and the notice tells them why the project left their list.

    The project row is locked first, the same lock send_request takes (Liwa's review of
    #60): a send that arrives during the removal waits, then finds the student no longer
    on the class list. Without it, a send could insert a pending request after the
    withdrawal, and that request would survive the removal.
    """
    lock_if_due(db, project)
    project = lock_repo.get_for_update(db, project.id) or project  # re-read under the lock
    entry = project_repo.get_entry(db, project.id, entry_id)
    if entry is None:
        raise not_found()
    if project.published_at is not None:
        raise AppError("PROJECT_PUBLISHED", 409)
    config_repo.bump_draft_revision(db, project.id)  # D34: the student leaves the draft
    if entry.student_id is not None:
        changed = request_repo.withdraw_for_student(db, project.id, entry.student_id, clock.now())
        _notify_withdrawn(db, project, changed)
    project_repo.remove_entry(db, entry)


def _notify_added_to_project(db: Session, project: Project, entries: Sequence) -> None:
    """REQ-39: an in-app added_to_project notice for each added student who already has an
    account. Students without one get it when they verify (link_new_account, D11)."""
    for entry in entries:
        if entry.student_id is not None:
            notify(
                db,
                entry.student_id,
                "added_to_project",
                project_id=project.id,
                payload={"projectTitle": project.title},
            )


def _notify_withdrawn(db: Session, project: Project, changed: Sequence[ChangedRequest]) -> None:
    """REQ-40: both students of each withdrawn request are told, each with the other's
    name (contract section 8: request_withdrawn needs otherStudentName)."""
    names = lock_repo.full_names(db, {i for c in changed for i in (c.sender_id, c.receiver_id)})
    for c in changed:
        for student_id, other_id in ((c.sender_id, c.receiver_id), (c.receiver_id, c.sender_id)):
            notify(
                db,
                student_id,
                "request_withdrawn",
                project_id=project.id,
                payload={
                    "projectTitle": project.title,
                    "otherStudentName": names.get(other_id, ""),
                },
            )


def link_new_account(db: Session, user: User) -> list[UUID]:
    """D11: called by Yosr's verify step once a student account is active. Links every
    class-list entry with this address to the account (REQ-32) and sends added_to_project
    for each of those projects (REQ-39). Returns the project ids. Does not commit."""
    project_ids = user_repo.link_class_list_entries(db, user)
    for project_id in project_ids:
        project = project_repo.get_by_id(db, project_id)
        if project is not None:
            notify(
                db,
                user.id,
                "added_to_project",
                project_id=project.id,
                payload={"projectTitle": project.title},
            )
    return project_ids


# ------------------------------------------------------------------ edit (REQ-38 - 40)
_COLUMN = {  # ProjectUpdate field -> its error key and column
    "title": "title",
    "course_name": "courseName",
    "description": "description",
    "min_team_size": "minTeamSize",
    "max_team_size": "maxTeamSize",
    "experience_required": "experienceRequired",
    "min_shared_hours": "minSharedHours",
    "requests_enabled": "requestsEnabled",
    "lock_at": "lockAt",
    "skill_requirements": "skillRequirements",
    "role_requirements": "roleRequirements",
}


def update_project(
    db: Session, project: Project, body: ProjectUpdate, now: datetime | None = None
) -> Project:
    """PATCH /projects/{id}: only the fields sent change (REQ-36, REQ-38 - 40, flow 15a).

    - After publication nothing changes: 409 PROJECT_PUBLISHED.
    - The lock date changes only before it has passed (409 LOCK_DATE_PASSED) and only to a
      future date (422 lockAt IN_PAST). Every other setting may change until publication.
    - The result is checked like a new project (REQ-36), every problem at once (422).
    - Requests turned off: every pending and accepted request is withdrawn. Maximum
      lowered: the pending requests of every student above it are withdrawn, accepted
      links stay (D12). Both students of each request are notified (REQ-40).
    - Lock date changed: every registered student on the class list is notified (REQ-39).
    """
    now = now or clock.now()
    lock_if_due(db, project)
    # Same lock as send_request: turning requests off or lowering the maximum must not
    # miss a request that is being sent at the same moment (REQ-40).
    project = lock_repo.get_for_update(db, project.id) or project
    if project.published_at is not None:
        raise AppError("PROJECT_PUBLISHED", 409)
    sent = body.model_fields_set
    lock_changes = (
        "lock_at" in sent and body.lock_at is not None and body.lock_at != project.lock_at
    )
    if lock_changes and (project.locked_at is not None or project.lock_at <= now):
        raise AppError("LOCK_DATE_PASSED", 409)

    problems = {
        _COLUMN[name]: REQUIRED for name in sent if name in _COLUMN and getattr(body, name) is None
    }
    if problems:
        raise AppError("VALIDATION_ERROR", 422, fields=problems)

    def value(name):
        return getattr(body, name) if name in sent else getattr(project, name)

    skills = (
        body.skill_requirements
        if "skill_requirements" in sent
        else [
            SkillRequirementInput(
                skill_id=r.skill_id, min_level=r.min_level, members_needed=r.members_needed
            )
            for r in project_repo.skill_reqs(db, project.id)
        ]
    )
    roles = (
        body.role_requirements
        if "role_requirements" in sent
        else [
            RoleRequirementInput(role_id=r.role_id, members_needed=r.members_needed)
            for r in project_repo.role_reqs(db, project.id)
        ]
    )
    requests_on = value("requests_enabled")
    max_links = value("max_links") if requests_on else None
    problems = validate_settings(
        SettingsToCheck(
            min_team_size=value("min_team_size"),
            max_team_size=value("max_team_size"),
            skill_requirements=skills,
            role_requirements=roles,
            requests_enabled=requests_on,
            max_links=max_links,
            lock_at=value("lock_at"),
        ),
        known_skill_ids=catalog_repo.existing_skill_ids(db, [r.skill_id for r in skills]),
        known_role_ids=catalog_repo.existing_role_ids(db, [r.role_id for r in roles]),
        check_lock_at=lock_changes,
        now=now,
    )
    if problems:
        raise AppError("VALIDATION_ERROR", 422, fields=problems)

    was_on, old_max = project.requests_enabled, project.max_links
    changes = {
        name: getattr(body, name)
        for name in sent
        if name in project_repo.SETTING_COLUMNS and name not in ("description", "max_links")
    }
    if "description" in sent:
        changes["description"] = body.description.strip() or None
    changes["max_links"] = max_links
    project_repo.update_settings(db, project, changes)
    if "skill_requirements" in sent:
        project_repo.replace_skill_reqs(
            db,
            project.id,
            [SkillReqData(r.skill_id, r.min_level, r.members_needed) for r in skills],
        )
    if "role_requirements" in sent:
        project_repo.replace_role_reqs(
            db, project.id, [RoleReqData(r.role_id, r.members_needed) for r in roles]
        )

    if was_on and not requests_on:  # REQ-40, Find Teammates is off: nothing is kept
        _notify_withdrawn(db, project, request_repo.withdraw_all(db, project.id, now))
    elif was_on and old_max is not None and max_links < old_max:  # REQ-40, D12
        over = request_repo.students_over_limit(db, project.id, max_links)
        _notify_withdrawn(db, project, request_repo.withdraw_pending_of(db, project.id, over, now))
    if lock_changes:  # REQ-39
        for student_id in project_repo.registered_student_ids(db, project.id):
            notify(
                db,
                student_id,
                "lock_date_changed",
                project_id=project.id,
                payload={"projectTitle": project.title, "newLockAt": project.lock_at},
            )
    return project


# ------------------------------------------------------------------ full profile (SEC-3)
def student_full_profile(db: Session, project: Project, entry_id: UUID) -> StudentFullProfile:
    """GET /projects/{id}/class-list/{entryId}/profile (SEC-3, REQ-12, D21).

    After the lock date: the entry's snapshot (the version saved before the lock date, or
    nothing). Before: the student's live profile. "none" when there is no profile to show
    (no account, never saved, or a snapshot without a version).
    """
    lock_if_due(db, project)
    entry = project_repo.get_entry(db, project.id, entry_id)
    if entry is None:
        raise not_found()
    student = user_repo.get_by_id(db, entry.student_id) if entry.student_id else None

    version, source, complete = None, "none", False
    if project.locked_at is not None:
        found = project_repo.snapshot_of_entry(db, entry.id)
        if found is not None and found[1] is not None:
            version, source, complete = found[1], "snapshot", found[0].is_complete
    elif student is not None:
        version = project_repo.live_version_of(db, student.id)
        if version is not None:
            source, complete = "live", version.is_complete

    if version is None:
        return StudentFullProfile(
            entry_id=entry.id,
            full_name=student.full_name if student else None,
            email=entry.email,
            source="none",
            saved_at=None,
            skills=[],
            roles=[],
            has_experience=None,
            working_preferences=None,
            slots=[],
            is_complete=False,
        )
    skill_levels = {UUID(s["skillId"]): s["level"] for s in version.skills}
    role_ids = [UUID(r) for r in version.role_ids]
    skills = catalog_repo.skills_by_ids(db, skill_levels)
    roles = catalog_repo.roles_by_ids(db, role_ids)
    return StudentFullProfile(
        entry_id=entry.id,
        full_name=student.full_name if student else None,
        email=entry.email,
        source=source,
        saved_at=version.saved_at,
        skills=sorted(
            (
                SkillLevelOut(skill_id=i, name=skills[i].name, level=level)
                for i, level in skill_levels.items()
                if i in skills
            ),
            key=lambda s: s.name.casefold(),
        ),
        roles=sorted(
            (TeamRoleOut(id=i, name=roles[i].name) for i in role_ids if i in roles),
            key=lambda r: r.name.casefold(),
        ),
        has_experience=version.has_experience,
        working_preferences=version.working_preferences,
        slots=sorted(version.slots),
        is_complete=complete,
    )
