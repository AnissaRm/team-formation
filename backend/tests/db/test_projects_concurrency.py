"""Removing a student while a teammate request to them is being sent (REQ-40). Owner: Sara.

Liwa's review of #60: removal and send_request must take the same project row lock, so no
pending or accepted request involving the removed student survives once both finish. Two
real sessions and two transactions on PostgreSQL; the rows are committed on purpose and
removed again by the shared db_session fixture (tests/conftest.py).
"""

from __future__ import annotations

import threading
import time
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.errors import AppError
from app.db.models import ClassListEntry, Project, TeammateRequest
from app.db.repositories import catalog, profiles, users
from app.db.repositories import projects as project_repo
from app.db.repositories.profiles import ProfileData
from app.db.repositories.projects import NewProject
from app.modules.projects import service as project_service
from app.modules.requests import service as request_service

NOW = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
RUN = uuid4().hex[:8]


def _committed_class(engine):
    """A project (requests on) with two registered students who have complete profiles."""
    with Session(engine, expire_on_commit=False) as db, db.begin():
        py, _ = catalog.find_or_create_skill(db, f"Python {RUN}")
        hoca = users.create_pending(
            db,
            email=f"hoca.{RUN}@medipol.edu.tr",
            password_hash="h",
            full_name="Hoca",
            role="instructor",
        )
        users.activate(db, hoca)
        project = project_repo.create(
            db,
            instructor_id=hoca.id,
            data=NewProject(
                title="Race",
                course_name="SE",
                description=None,
                min_team_size=2,
                max_team_size=4,
                lock_at=NOW + timedelta(days=3),
                requests_enabled=True,
                max_links=3,
            ),
        )
        people = []
        for name in ("ali", "ece"):
            u = users.create_pending(
                db,
                email=f"{name}.{RUN}@std.medipol.edu.tr",
                password_hash="h",
                full_name=name.title(),
                role="student",
            )
            users.activate(db, u)
            profiles.save_version(
                db,
                u.id,
                ProfileData(
                    skills={py.id: "advanced"},
                    role_ids=frozenset(),
                    slots=frozenset({18}),
                    has_experience=False,
                ),
                NOW - timedelta(days=1),
            )
            people.append(u)
        project_repo.add_class_list_entries(db, project.id, [u.email for u in people])
        entry = db.scalar(
            select(ClassListEntry).where(
                ClassListEntry.project_id == project.id, ClassListEntry.student_id == people[0].id
            )
        )
        return project.id, entry.id, people[0], people[1]


def test_send_during_removal_leaves_no_request(db_session, db_engine):
    """REQ-40: Ece sends to Ali while the instructor removes Ali. Removal holds the project
    lock, the send waits, then finds Ali gone (422). No open request involves Ali."""
    clock.set_now(NOW)
    project_id, ali_entry, ali, ece = _committed_class(db_engine)
    outcome: dict = {}

    remover = Session(db_engine)
    sender = Session(db_engine)
    try:
        project_service.remove_student(remover, remover.get(Project, project_id), ali_entry)

        def send():  # the second request, arriving while the removal is not committed
            try:
                request_service.send_request(sender, sender.get(Project, project_id), ece, ali.id)
                sender.commit()
                outcome["result"] = "sent"
            except AppError as err:
                sender.rollback()
                outcome["result"] = err.code

        thread = threading.Thread(target=send)
        thread.start()
        time.sleep(1.0)
        waited = thread.is_alive()  # blocked on the project row lock
        remover.commit()
        thread.join(timeout=30)
    finally:
        remover.close()
        sender.close()

    assert waited, "the send did not wait for the removal's project lock"
    assert outcome["result"] == "VALIDATION_ERROR"  # Ali is no longer a classmate
    with Session(db_engine) as check:
        open_requests = check.scalars(
            select(TeammateRequest).where(
                TeammateRequest.project_id == project_id,
                TeammateRequest.status.in_(("pending", "accepted")),
                or_(TeammateRequest.sender_id == ali.id, TeammateRequest.receiver_id == ali.id),
            )
        ).all()
        assert open_requests == []
        assert check.get(ClassListEntry, ali_entry) is None
