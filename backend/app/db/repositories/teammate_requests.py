"""RequestRepo: teammate requests of Find Teammates (REQ-18 – 26, REQ-40).

Owner: Yosr. Callers: Sara's requests and projects services, and the lock job.
Plain functions that take a Session. They never commit: get_db commits once per request.

Rules kept here, so every caller counts the same way
- A link is a pending or accepted request, sent or received (REQ-19).
- At most one pending or accepted request between two students in a project (REQ-23);
  the partial unique index uq_teammate_requests_open_pair enforces it.
- A sender may not send again to the same receiver unless the earlier request was
  withdrawn (REQ-22); uq_teammate_requests_no_resend enforces it.
- Only a pending request can be answered or cancelled. answer() changes the row only
  while it is still pending, so two clicks cannot both succeed.

The order of the send checks (feature open, own profile, receiver, existing request,
resend, link limits) is the requests service's job. The service locks the project row
first (ProjectRepo.get_for_update), which makes the link counts safe to use.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from sqlalchemy import case, func, or_, select, union_all, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.models import TeammateRequest, User

OPEN = ("pending", "accepted")  # the statuses that count as a link (REQ-19)
ANSWERS = ("accepted", "declined", "cancelled")
# Same rule as uq_teammate_requests_no_resend: every earlier status except withdrawn
# blocks a new request in the same direction. Pending/accepted are caught first by
# find_open_between, so in practice this means declined, cancelled or expired.
BLOCKS_RESEND = ("declined", "cancelled", "expired")
UNIQUE_INDEXES = ("uq_teammate_requests_open_pair", "uq_teammate_requests_no_resend")


@dataclass(frozen=True)
class MyRequest:
    """One row of GET /projects/{id}/teammate-requests, seen from `student_id`."""

    id: uuid.UUID
    direction: Literal["sent", "received"]
    other_student_id: uuid.UUID
    other_name: str
    status: str
    created_at: datetime
    answered_at: datetime | None


@dataclass(frozen=True)
class ChangedRequest:
    """A request the lock job or a settings change expired / withdrew; the caller
    notifies the people concerned (REQ-26: the sender; REQ-40: both sides)."""

    id: uuid.UUID
    sender_id: uuid.UUID
    receiver_id: uuid.UUID
    old_status: str


def _involves(student_id: uuid.UUID):
    return or_(TeammateRequest.sender_id == student_id, TeammateRequest.receiver_id == student_id)


# ------------------------------------------------------------------- reads
def get_by_id(session: Session, request_id: uuid.UUID) -> TeammateRequest | None:
    return session.get(TeammateRequest, request_id)


def get_for_update(session: Session, request_id: uuid.UUID) -> TeammateRequest | None:
    """The request locked FOR UPDATE (accept, decline, cancel)."""
    return session.scalars(
        select(TeammateRequest).where(TeammateRequest.id == request_id).with_for_update()
    ).one_or_none()


def list_for_student(
    session: Session, project_id: uuid.UUID, student_id: uuid.UUID
) -> list[MyRequest]:
    """My sent and received requests in this project, newest first, with the other
    student's name (REQ-17). One query."""
    other_id = case(
        (TeammateRequest.sender_id == student_id, TeammateRequest.receiver_id),
        else_=TeammateRequest.sender_id,
    )
    rows = session.execute(
        select(TeammateRequest, User.full_name)
        .join(User, User.id == other_id)
        .where(TeammateRequest.project_id == project_id, _involves(student_id))
        .order_by(TeammateRequest.created_at.desc(), TeammateRequest.id)
    )
    return [
        MyRequest(
            id=r.id,
            direction="sent" if r.sender_id == student_id else "received",
            other_student_id=r.receiver_id if r.sender_id == student_id else r.sender_id,
            other_name=name,
            status=r.status,
            created_at=r.created_at,
            answered_at=r.answered_at,
        )
        for r, name in rows
    ]


def find_open_between(
    session: Session, project_id: uuid.UUID, a: uuid.UUID, b: uuid.UUID
) -> TeammateRequest | None:
    """The pending or accepted request between a and b, in either direction (REQ-23,
    flow 5f: the send returns it instead of creating a second one)."""
    return session.scalars(
        select(TeammateRequest).where(
            TeammateRequest.project_id == project_id,
            TeammateRequest.status.in_(OPEN),
            or_(
                (TeammateRequest.sender_id == a) & (TeammateRequest.receiver_id == b),
                (TeammateRequest.sender_id == b) & (TeammateRequest.receiver_id == a),
            ),
        )
    ).one_or_none()


def resend_blocked(
    session: Session, project_id: uuid.UUID, sender_id: uuid.UUID, receiver_id: uuid.UUID
) -> bool:
    """True if sender's earlier request to receiver was declined or cancelled (REQ-22).
    Only this direction: the receiver may still send to the sender."""
    return session.scalar(
        select(
            select(TeammateRequest.id)
            .where(
                TeammateRequest.project_id == project_id,
                TeammateRequest.sender_id == sender_id,
                TeammateRequest.receiver_id == receiver_id,
                TeammateRequest.status.in_(BLOCKS_RESEND),
            )
            .exists()
        )
    )


def links_used(session: Session, project_id: uuid.UUID, student_id: uuid.UUID) -> int:
    """Pending or accepted requests, sent or received (REQ-19). Shown to the student
    themself as linksUsed; never shown for another student (REQ-20)."""
    return session.scalar(
        select(func.count())
        .select_from(TeammateRequest)
        .where(
            TeammateRequest.project_id == project_id,
            TeammateRequest.status.in_(OPEN),
            _involves(student_id),
        )
    )


def pending_received(session: Session, project_id: uuid.UUID, student_id: uuid.UUID) -> int:
    """N in "You have N pending requests. Decline one to free a slot." (LINK_LIMIT_SELF
    details.pendingReceived, REQ-19)."""
    return session.scalar(
        select(func.count())
        .select_from(TeammateRequest)
        .where(
            TeammateRequest.project_id == project_id,
            TeammateRequest.receiver_id == student_id,
            TeammateRequest.status == "pending",
        )
    )


def students_over_limit(session: Session, project_id: uuid.UUID, max_links: int) -> list[uuid.UUID]:
    """Students whose links are above `max_links` (REQ-40: lowering the maximum)."""
    is_open = (TeammateRequest.project_id == project_id) & TeammateRequest.status.in_(OPEN)
    per_student = union_all(
        select(TeammateRequest.sender_id.label("student_id")).where(is_open),
        select(TeammateRequest.receiver_id.label("student_id")).where(is_open),
    ).subquery()
    return list(
        session.scalars(
            select(per_student.c.student_id)
            .group_by(per_student.c.student_id)
            .having(func.count() > max_links)
            .order_by(per_student.c.student_id)
        )
    )


# ------------------------------------------------------------------- writes
def create_pending(
    session: Session,
    *,
    project_id: uuid.UUID,
    sender_id: uuid.UUID,
    receiver_id: uuid.UUID,
    now: datetime,
) -> TeammateRequest | None:
    """Insert a pending request (REQ-18). Returns None if one of the two unique indexes
    refuses it (an open request between the two already exists, or a resend that REQ-22
    forbids); the caller then re-reads with find_open_between. Other errors are raised."""
    request = TeammateRequest(
        project_id=project_id,
        sender_id=sender_id,
        receiver_id=receiver_id,
        status="pending",
        created_at=now,
    )
    savepoint = session.begin_nested()
    session.add(request)
    try:
        savepoint.commit()
    except IntegrityError as exc:
        savepoint.rollback()
        if any(name in str(exc.orig) for name in UNIQUE_INDEXES):
            return None
        raise
    return request


def answer(
    session: Session, request_id: uuid.UUID, status: str, now: datetime
) -> TeammateRequest | None:
    """accepted / declined (receiver, REQ-24) or cancelled (sender, REQ-25).

    Changes the row only if it is still pending and returns it; returns None otherwise,
    and the caller answers REQUEST_NOT_PENDING with the current status. Who may answer,
    and the lock-date check, are the service's job."""
    if status not in ANSWERS:
        raise ValueError(f"not an answer: {status!r}")
    changed = session.scalar(
        update(TeammateRequest)
        .where(TeammateRequest.id == request_id, TeammateRequest.status == "pending")
        .values(status=status, answered_at=now)
        .returning(TeammateRequest.id)
    )
    if changed is None:
        return None
    request = session.get(TeammateRequest, changed)
    session.refresh(request)
    return request


def _close(
    session: Session,
    project_id: uuid.UUID,
    *,
    new_status: str,
    from_statuses: tuple[str, ...],
    now: datetime,
    student_ids: Iterable[uuid.UUID] | None = None,
) -> list[ChangedRequest]:
    old = (
        select(TeammateRequest.id, TeammateRequest.status)
        .where(
            TeammateRequest.project_id == project_id,
            TeammateRequest.status.in_(from_statuses),
        )
        .with_for_update()
    )
    if student_ids is not None:
        ids = set(student_ids)
        if not ids:
            return []
        old = old.where(
            or_(TeammateRequest.sender_id.in_(ids), TeammateRequest.receiver_id.in_(ids))
        )
    old_status = dict(session.execute(old).all())
    if not old_status:
        return []
    rows = session.execute(
        update(TeammateRequest)
        .where(TeammateRequest.id.in_(old_status))
        # An accepted request keeps the time it was accepted.
        .values(status=new_status, answered_at=func.coalesce(TeammateRequest.answered_at, now))
        .returning(TeammateRequest.id, TeammateRequest.sender_id, TeammateRequest.receiver_id)
        .execution_options(synchronize_session="fetch")
    )
    changed = [
        ChangedRequest(id=i, sender_id=s, receiver_id=r, old_status=old_status[i])
        for i, s, r in rows
    ]
    return sorted(changed, key=lambda c: str(c.id))


def expire_pending(session: Session, project_id: uuid.UUID, now: datetime) -> list[ChangedRequest]:
    """Lock job (REQ-26): every pending request of the project becomes expired.
    Notify each sender (request_expired). Accepted requests are kept."""
    return _close(session, project_id, new_status="expired", from_statuses=("pending",), now=now)


def withdraw_pending_of(
    session: Session, project_id: uuid.UUID, student_ids: Iterable[uuid.UUID], now: datetime
) -> list[ChangedRequest]:
    """Maximum lowered (REQ-40, D12): all pending requests of these students (sent or
    received) become withdrawn; their accepted links are kept. Use with
    students_over_limit(new maximum). Notify both sides (request_withdrawn)."""
    return _close(
        session,
        project_id,
        new_status="withdrawn",
        from_statuses=("pending",),
        now=now,
        student_ids=student_ids,
    )


def withdraw_all(session: Session, project_id: uuid.UUID, now: datetime) -> list[ChangedRequest]:
    """Requests turned off (REQ-40, flow 7b): every pending and accepted request becomes
    withdrawn, so Generate Teams no longer uses the accepted pairs."""
    return _close(session, project_id, new_status="withdrawn", from_statuses=OPEN, now=now)


def withdraw_for_student(
    session: Session, project_id: uuid.UUID, student_id: uuid.UUID, now: datetime
) -> list[ChangedRequest]:
    """Student removed from the class list (REQ-40): all their pending and accepted
    requests become withdrawn."""
    return _close(
        session,
        project_id,
        new_status="withdrawn",
        from_statuses=OPEN,
        now=now,
        student_ids=[student_id],
    )
