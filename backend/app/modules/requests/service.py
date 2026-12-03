"""Business rules of the `requests` module: Find Teammates (REQ-14 - 26). Owner: Sara.

TeammateRequestController of Part 3 (section 2.3, Figure 3.2): recommendations, the
sending rules in the contract's order, and the answers. SQL is in the repositories
(Yosr's teammate_requests and lock, Sara's projects); notifications use Liwa's notify()
in the same transaction as the change (Shared contracts section 8).

Every project-scoped call starts with ensure_locked (Yosr's lock job): once the lock date
has passed, pending requests are expired before anything is read or changed (REQ-26).

Ranking (REQ-16): "how well they complement the Student and fit the project
requirements, using current profiles. Experience may be used for ranking but shall never
be shown". The points are in rank_score(); the score itself is never returned.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy.orm import Session

from app.core import clock
from app.core.errors import AppError, forbidden, not_found
from app.db.models import Project, TeammateRequest, User
from app.db.repositories import catalog as catalog_repo
from app.db.repositories import lock as lock_repo
from app.db.repositories import profiles as profile_repo
from app.db.repositories import projects as project_repo
from app.db.repositories import teammate_requests as request_repo
from app.db.repositories import users as user_repo
from app.db.repositories.projects import LiveProfileRow
from app.modules.notifications.service import notify
from app.modules.profiles.lock_job import ensure_locked
from app.modules.projects.service import find_teammates_state
from app.modules.requests.schemas import (
    MyRequests,
    Recommendation,
    Recommendations,
    SkillLevel,
    StudentCard,
    TeammateRequestOut,
    TeamRoleOut,
)

LEVEL = {"beginner": 1, "intermediate": 2, "advanced": 3}

# Ranking points (REQ-16). Project fit counts most, and filling a gap the student has
# counts more than repeating a strength they already bring (complement).
FILLS_MY_GAP = 6  # meets a required skill / preferred role the student does not
ALSO_MEETS = 2  # meets it, but the student already does too
HAS_IT_BELOW_LEVEL = 1  # has a required skill, below the minimum level
OTHER_NEW_SKILL = 1  # any other skill the student does not have
HOURS_MET = 4  # shared hours reach the project minimum (or 1 hour when there is none)
EXPERIENCE_COMPLEMENT = 3  # experience required, the student has none and they do


# ------------------------------------------------------------------ live profiles
@dataclass(frozen=True)
class Person:
    """One student's live profile as Find Teammates sees it (REQ-16: current profiles)."""

    student_id: UUID
    full_name: str
    complete: bool
    skills: Mapping[UUID, str]  # skill_id -> beginner / intermediate / advanced
    roles: frozenset[UUID]
    slots: frozenset[int]
    has_experience: bool  # used for ranking only, never shown (SEC-3)


def _person(student_id: UUID, full_name: str, version) -> Person:
    if version is None:
        return Person(student_id, full_name, False, {}, frozenset(), frozenset(), False)
    return Person(
        student_id=student_id,
        full_name=full_name,
        complete=bool(version.is_complete),
        skills={UUID(s["skillId"]): s["level"] for s in version.skills},
        roles=frozenset(UUID(r) for r in version.role_ids),
        slots=frozenset(version.slots),
        has_experience=bool(version.has_experience),
    )


def _class_list_people(db: Session, project_id: UUID) -> dict[UUID, Person]:
    rows: list[LiveProfileRow] = project_repo.class_list_live_profiles(db, project_id)
    return {r.student_id: _person(r.student_id, r.full_name, r.version) for r in rows}


def _people_for(db: Session, project_id: UUID, ids: Iterable[UUID]) -> dict[UUID, Person]:
    """The class list's people, plus anyone in `ids` no longer on it (removed students
    still appear in old requests)."""
    people = _class_list_people(db, project_id)
    for student_id in set(ids) - people.keys():
        user = user_repo.get_by_id(db, student_id)
        version = profile_repo.get_current_version(db, student_id)
        people[student_id] = _person(student_id, user.full_name if user else "", version)
    return people


# ------------------------------------------------------------------ ranking (REQ-16)
@dataclass(frozen=True)
class Requirements:
    skills: Sequence[tuple[UUID, str]]  # (skill_id, min_level)
    roles: Sequence[UUID]
    experience_required: bool
    min_shared_hours: int


def _requirements(db: Session, project: Project) -> Requirements:
    return Requirements(
        skills=[(r.skill_id, r.min_level) for r in project_repo.skill_reqs(db, project.id)],
        roles=[r.role_id for r in project_repo.role_reqs(db, project.id)],
        experience_required=project.experience_required,
        min_shared_hours=project.min_shared_hours,
    )


def _meets(person: Person, skill_id: UUID, min_level: str) -> bool:
    level = person.skills.get(skill_id)
    return level is not None and LEVEL[level] >= LEVEL[min_level]


def rank_score(me: Person, other: Person, req: Requirements) -> int:
    """How well `other` complements `me` and fits the project (REQ-16). Never returned."""
    score = 0
    for skill_id, min_level in req.skills:
        if _meets(other, skill_id, min_level):
            score += ALSO_MEETS if _meets(me, skill_id, min_level) else FILLS_MY_GAP
        elif skill_id in other.skills:
            score += HAS_IT_BELOW_LEVEL
    required = {skill_id for skill_id, _ in req.skills}
    score += OTHER_NEW_SKILL * len(other.skills.keys() - me.skills.keys() - required)
    for role_id in req.roles:
        if role_id in other.roles:
            score += ALSO_MEETS if role_id in me.roles else FILLS_MY_GAP
    if len(me.slots & other.slots) >= max(req.min_shared_hours, 1):
        score += HOURS_MET
    if req.experience_required and not me.has_experience and other.has_experience:
        score += EXPERIENCE_COMPLEMENT
    return score


def rank(me: Person, others: Iterable[Person], req: Requirements) -> list[Person]:
    """Best first. Ties: more shared hours, then name, then id, so the order is stable."""
    return sorted(
        others,
        key=lambda o: (
            -rank_score(me, o, req),
            -len(me.slots & o.slots),
            o.full_name.casefold(),
            str(o.student_id),
        ),
    )


# ------------------------------------------------------------------ cards (SEC-3)
class _Cards:
    """Builds StudentCards with skill and role names, one catalog lookup per call."""

    def __init__(self, db: Session, people: Iterable[Person]):
        people = list(people)
        self.skills = catalog_repo.skills_by_ids(db, {s for p in people for s in p.skills})
        self.roles = catalog_repo.roles_by_ids(db, {r for p in people for r in p.roles})

    def fields(self, viewer: Person | None, other: Person) -> dict:
        shared = sorted(viewer.slots & other.slots) if viewer is not None else []
        skills = [
            SkillLevel(skill_id=s, name=self.skills[s].name, level=level)
            for s, level in other.skills.items()
            if s in self.skills
        ]
        roles = [TeamRoleOut(id=r, name=self.roles[r].name) for r in other.roles if r in self.roles]
        return {
            "student_id": other.student_id,
            "full_name": other.full_name,
            "skills": sorted(skills, key=lambda s: s.name.casefold()),
            "roles": sorted(roles, key=lambda r: r.name.casefold()),
            "shared_hours": len(shared),
            "shared_slots": shared,
        }

    def card(self, viewer: Person | None, other: Person) -> StudentCard:
        return StudentCard(**self.fields(viewer, other))


def _request_out(
    request: TeammateRequest, viewer_id: UUID, people: Mapping[UUID, Person], cards: _Cards
) -> TeammateRequestOut:
    sent = request.sender_id == viewer_id
    other_id = request.receiver_id if sent else request.sender_id
    return TeammateRequestOut(
        id=request.id,
        project_id=request.project_id,
        status=request.status,
        direction="sent" if sent else "received",
        other=cards.card(people.get(viewer_id), people[other_id]),
        created_at=request.created_at,
        answered_at=request.answered_at,
    )


def _one_request_out(db: Session, request: TeammateRequest, viewer_id: UUID) -> TeammateRequestOut:
    people = _people_for(db, request.project_id, (request.sender_id, request.receiver_id))
    pair = [people[request.sender_id], people[request.receiver_id]]
    return _request_out(request, viewer_id, people, _Cards(db, pair))


# ------------------------------------------------------------------ checks
def _check_open(project: Project, now: datetime) -> None:
    """REQ-14, flows 2a / 2b / 5a: Find Teammates must be on and before the lock date."""
    state = find_teammates_state(project, now)
    if state == "off":
        raise AppError("REQUESTS_OFF", 409)
    if state == "read_only":
        raise AppError("REQUESTS_CLOSED", 409)


def _check_own_profile(me: Person | None) -> Person:
    """REQ-15, flow 2c: the student's own live profile must be complete."""
    if me is None or not me.complete:
        raise AppError("PROFILE_INCOMPLETE", 409)
    return me


# ------------------------------------------------------------------ endpoints
def recommendations(db: Session, project: Project, user: User) -> Recommendations:
    """GET /projects/{id}/teammates/recommendations (REQ-14 - 17, flows 2 - 3)."""
    now = clock.now()
    ensure_locked(db, project)
    _check_open(project, now)
    people = _class_list_people(db, project.id)
    me = _check_own_profile(people.get(user.id))
    candidates = [p for p in people.values() if p.student_id != user.id and p.complete]
    ranked = rank(me, candidates, _requirements(db, project))

    mine = request_repo.list_for_student(db, project.id, user.id)  # newest first
    latest: dict[UUID, str] = {}  # newest request with each classmate, either direction
    open_status: dict[UUID, str] = {}  # the pending or accepted one, if any (REQ-23)
    resend_blocked: set[UUID] = set()
    for r in mine:
        latest.setdefault(r.other_student_id, r.status)
        if r.status in request_repo.OPEN:
            open_status.setdefault(r.other_student_id, r.status)
        if r.direction == "sent" and r.status in request_repo.BLOCKS_RESEND:
            resend_blocked.add(r.other_student_id)

    links = request_repo.links_used(db, project.id, user.id)
    at_max = links >= project.max_links
    cards = _Cards(db, [me, *ranked])
    items = []
    for other in ranked:
        sid = other.student_id
        reason = None
        if sid in open_status:
            reason = "REQUEST_ALREADY_EXISTS"
        elif sid in resend_blocked:
            reason = "REQUEST_RESEND_NOT_ALLOWED"
        elif at_max:
            reason = "LINK_LIMIT_SELF"
        status = open_status.get(sid, latest.get(sid))
        items.append(
            Recommendation(
                **cards.fields(me, other),
                request_status=status,
                can_send_request=reason is None,
                send_blocked_reason=reason,
            )
        )
    return Recommendations(links_used=links, max_links=project.max_links, recommendations=items)


def my_requests(db: Session, project: Project, user: User) -> MyRequests:
    """GET /projects/{id}/teammate-requests (REQ-14, REQ-17). Readable in every state;
    after the lock date the pending ones are shown as expired (flow 2b)."""
    now = clock.now()
    ensure_locked(db, project)
    rows = request_repo.list_for_student(db, project.id, user.id)
    people = _people_for(db, project.id, [user.id, *(r.other_student_id for r in rows)])
    cards = _Cards(db, [people[user.id], *(people[r.other_student_id] for r in rows)])
    me = people[user.id]
    sent, received = [], []
    for r in rows:
        out = TeammateRequestOut(
            id=r.id,
            project_id=project.id,
            status=r.status,
            direction=r.direction,
            other=cards.card(me, people[r.other_student_id]),
            created_at=r.created_at,
            answered_at=r.answered_at,
        )
        (sent if r.direction == "sent" else received).append(out)
    return MyRequests(
        state=find_teammates_state(project, now),
        links_used=request_repo.links_used(db, project.id, user.id),
        max_links=project.max_links,
        sent=sent,
        received=received,
    )


def send_request(
    db: Session, project: Project, user: User, receiver_id: UUID
) -> tuple[TeammateRequestOut, bool]:
    """POST /projects/{id}/teammate-requests (REQ-18 - 23). Returns (request, created).

    Checked in the contract's order: REQUESTS_OFF / REQUESTS_CLOSED, PROFILE_INCOMPLETE,
    RECEIVER_PROFILE_INCOMPLETE, existing request (200), REQUEST_RESEND_NOT_ALLOWED,
    LINK_LIMIT_SELF, RECEIVER_FULL. The project row is locked first, so two sends at the
    same time cannot both pass the link counts (REQ-19)."""
    now = clock.now()
    ensure_locked(db, project)
    project = lock_repo.get_for_update(db, project.id) or project
    _check_open(project, now)
    people = _class_list_people(db, project.id)
    me = _check_own_profile(people.get(user.id))
    other = people.get(receiver_id)
    if other is None or receiver_id == user.id:
        # Not a registered classmate on this class list (or the student themself).
        raise AppError("VALIDATION_ERROR", 422, fields={"receiverId": "NOT_IN_LIST"})
    if not other.complete:
        raise AppError("RECEIVER_PROFILE_INCOMPLETE", 409)  # REQ-21, flow 5d

    existing = request_repo.find_open_between(db, project.id, user.id, receiver_id)
    if existing is not None:  # REQ-23, flow 5f: return it, never a second one
        return _one_request_out(db, existing, user.id), False
    if request_repo.resend_blocked(db, project.id, user.id, receiver_id):
        raise AppError("REQUEST_RESEND_NOT_ALLOWED", 409)  # REQ-22, flow 5e
    if request_repo.links_used(db, project.id, user.id) >= project.max_links:
        details = {
            "pendingReceived": request_repo.pending_received(db, project.id, user.id),
            "max": project.max_links,
        }
        raise AppError("LINK_LIMIT_SELF", 409, details=details)  # REQ-19, flow 5b
    if request_repo.links_used(db, project.id, receiver_id) >= project.max_links:
        raise AppError("RECEIVER_FULL", 409)  # REQ-20, flow 5c: no count revealed

    created = request_repo.create_pending(
        db, project_id=project.id, sender_id=user.id, receiver_id=receiver_id, now=now
    )
    if created is None:  # the unique indexes caught a race (REQ-22, REQ-23)
        existing = request_repo.find_open_between(db, project.id, user.id, receiver_id)
        if existing is not None:
            return _one_request_out(db, existing, user.id), False
        raise AppError("REQUEST_RESEND_NOT_ALLOWED", 409)
    notify(  # REQ-18, step 6
        db,
        receiver_id,
        "request_received",
        project_id=project.id,
        payload={"projectTitle": project.title, "otherStudentName": me.full_name},
    )
    cards = _Cards(db, [me, other])
    return _request_out(created, user.id, {me.student_id: me, other.student_id: other}, cards), True


def get_request(db: Session, user: User, request_id: UUID) -> TeammateRequestOut:
    """GET /teammate-requests/{id} (REQ-24): only the sender or the receiver; anyone else
    gets 404, so the request's existence is not revealed."""
    request = request_repo.get_by_id(db, request_id)
    if request is None or user.id not in (request.sender_id, request.receiver_id):
        raise not_found()
    project = project_repo.get_by_id(db, request.project_id)
    if project is not None and ensure_locked(db, project):
        db.refresh(request)
    return _one_request_out(db, request, user.id)


# What each action does: who may do it, the new status, who is notified and with what.
_ACTIONS = {
    "accept": ("receiver", "accepted", "sender", "request_accepted"),  # REQ-24, step 10
    "decline": ("receiver", "declined", "sender", "request_declined"),  # REQ-24, flow 9a
    "cancel": ("sender", "cancelled", "receiver", "request_cancelled"),  # REQ-25, flow 7a
}


def answer_request(db: Session, user: User, request_id: UUID, action: str) -> TeammateRequestOut:
    """POST /teammate-requests/{id}/accept | decline | cancel.

    Accepting is allowed at the maximum (step 9). A request that is no longer pending
    gives REQUEST_NOT_PENDING with its current status and changes nothing (flows 7b, 9b,
    9c), also when the lock date has just passed and it expired."""
    actor_side, new_status, notified_side, kind = _ACTIONS[action]
    request = request_repo.get_for_update(db, request_id)
    if request is None or user.id not in (request.sender_id, request.receiver_id):
        raise not_found()
    sides = {"sender": request.sender_id, "receiver": request.receiver_id}
    if sides[actor_side] != user.id:
        raise forbidden()  # e.g. the sender tries to accept their own request
    project = project_repo.get_by_id(db, request.project_id)
    if ensure_locked(db, project):
        db.refresh(request)
    if request.status != "pending":
        raise AppError("REQUEST_NOT_PENDING", 409, details={"status": request.status})
    now = clock.now()
    _check_open(project, now)
    answered = request_repo.answer(db, request.id, new_status, now)
    if answered is None:  # answered a moment ago by another click (flow 9c)
        db.refresh(request)
        raise AppError("REQUEST_NOT_PENDING", 409, details={"status": request.status})
    actor = user_repo.get_by_id(db, user.id)
    notify(
        db,
        sides[notified_side],
        kind,
        project_id=project.id,
        payload={"projectTitle": project.title, "otherStudentName": actor.full_name},
    )
    return _one_request_out(db, answered, user.id)
