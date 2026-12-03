"""RequestRepo against PostgreSQL (REQ-18 – 26, REQ-40). Owner: Yosr."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from app.db.models import Project
from app.db.repositories import teammate_requests as repo
from app.db.repositories import users

NOW = datetime(2026, 11, 30, 10, 0, tzinfo=UTC)


def _user(db, email, role="student"):
    u = users.create_pending(db, email=email, password_hash="h", full_name=email[:3], role=role)
    users.activate(db, u)
    return u


def _project(db):
    hoca = _user(db, "hoca@medipol.edu.tr", "instructor")
    p = Project(
        instructor_id=hoca.id,
        title="P",
        course_name="SE",
        min_team_size=2,
        max_team_size=4,
        requests_enabled=True,
        max_links=2,
        lock_at=NOW + timedelta(days=3),
    )
    db.add(p)
    db.flush()
    return p


@pytest.fixture()
def world(db_session):
    p = _project(db_session)
    a, b, c, d = (
        _user(db_session, f"{n}@std.medipol.edu.tr") for n in ("ali", "bob", "can", "dan")
    )
    return db_session, p, a, b, c, d


def _send(db, p, s, r, minutes=0):
    return repo.create_pending(
        db, project_id=p.id, sender_id=s.id, receiver_id=r.id, now=NOW + timedelta(minutes=minutes)
    )


def test_create_pending_and_read_back(world):
    db, p, a, b, *_ = world
    req = _send(db, p, a, b)
    assert req.status == "pending" and req.answered_at is None
    assert repo.get_by_id(db, req.id) is req
    assert repo.get_for_update(db, req.id) is req


def test_only_one_open_request_between_two_students_req23(world):
    db, p, a, b, *_ = world
    first = _send(db, p, a, b)
    assert _send(db, p, b, a) is None  # other direction refused by the index, session usable
    assert repo.find_open_between(db, p.id, b.id, a.id) == first
    assert repo.find_open_between(db, p.id, a.id, b.id) == first


def test_declined_or_cancelled_blocks_resend_one_way_only_req22(world):
    db, p, a, b, c, _ = world
    r1 = _send(db, p, a, b)
    repo.answer(db, r1.id, "declined", NOW)
    r2 = _send(db, p, a, c)
    repo.answer(db, r2.id, "cancelled", NOW)
    assert repo.resend_blocked(db, p.id, a.id, b.id)
    assert repo.resend_blocked(db, p.id, a.id, c.id)
    assert not repo.resend_blocked(db, p.id, b.id, a.id)
    assert _send(db, p, a, b) is None  # the database refuses it too
    back = _send(db, p, b, a)  # the receiver may still send (REQ-22)
    assert back is not None and back.status == "pending"


def test_withdrawn_does_not_block_resend(world):
    db, p, a, b, *_ = world
    _send(db, p, a, b)
    repo.withdraw_all(db, p.id, NOW)
    assert not repo.resend_blocked(db, p.id, a.id, b.id)
    assert _send(db, p, a, b) is not None


def test_links_count_pending_and_accepted_sent_and_received_req19(world):
    db, p, a, b, c, d = world
    r1 = _send(db, p, a, b)  # sent, pending
    r2 = _send(db, p, c, a)  # received, will be accepted
    r3 = _send(db, p, d, a)  # received, will be declined
    repo.answer(db, r2.id, "accepted", NOW)
    repo.answer(db, r3.id, "declined", NOW)
    assert repo.links_used(db, p.id, a.id) == 2
    assert repo.links_used(db, p.id, b.id) == 1
    assert repo.links_used(db, p.id, d.id) == 0
    assert repo.pending_received(db, p.id, b.id) == 1
    assert repo.pending_received(db, p.id, a.id) == 0
    assert r1.status == "pending"


def test_links_are_per_project(world):
    db, p, a, b, *_ = world
    other = Project(
        instructor_id=p.instructor_id,
        title="Q",
        course_name="SE",
        min_team_size=2,
        max_team_size=4,
        lock_at=p.lock_at,
    )
    db.add(other)
    db.flush()
    _send(db, other, a, b)
    assert repo.links_used(db, p.id, a.id) == 0
    assert repo.find_open_between(db, p.id, a.id, b.id) is None


def test_answer_only_while_pending(world):
    db, p, a, b, *_ = world
    req = _send(db, p, a, b)
    accepted = repo.answer(db, req.id, "accepted", NOW + timedelta(hours=1))
    assert accepted.status == "accepted"
    assert accepted.answered_at == NOW + timedelta(hours=1)
    assert repo.answer(db, req.id, "declined", NOW) is None  # REQUEST_NOT_PENDING
    assert repo.get_by_id(db, req.id).status == "accepted"
    with pytest.raises(ValueError):
        repo.answer(db, req.id, "expired", NOW)


def test_list_for_student_sent_and_received_with_names(world):
    db, p, a, b, c, _ = world
    _send(db, p, a, b, minutes=1)
    _send(db, p, c, a, minutes=2)
    _send(db, p, b, c, minutes=3)  # not mine
    rows = repo.list_for_student(db, p.id, a.id)
    assert [(r.direction, r.other_student_id, r.other_name) for r in rows] == [
        ("received", c.id, "can"),
        ("sent", b.id, "bob"),
    ]
    assert all(r.status == "pending" for r in rows)


def test_expire_pending_keeps_accepted_req26(world):
    db, p, a, b, c, d = world
    r1 = _send(db, p, a, b)
    r2 = _send(db, p, c, d)
    repo.answer(db, r2.id, "accepted", NOW)
    changed = repo.expire_pending(db, p.id, NOW + timedelta(days=3))
    assert [(x.id, x.sender_id, x.old_status) for x in changed] == [(r1.id, a.id, "pending")]
    assert repo.get_by_id(db, r1.id).status == "expired"
    assert repo.get_by_id(db, r1.id).answered_at == NOW + timedelta(days=3)
    assert repo.get_by_id(db, r2.id).status == "accepted"
    assert repo.expire_pending(db, p.id, NOW) == []  # idempotent


def test_lowering_max_withdraws_only_pending_of_students_over_limit_req40(world):
    db, p, a, b, c, d = world
    acc = _send(db, p, a, b)
    repo.answer(db, acc.id, "accepted", NOW)
    pend = _send(db, p, a, c)
    other = _send(db, p, c, d)
    assert repo.students_over_limit(db, p.id, 1) == sorted([a.id, c.id])  # 2 links each
    assert sorted(repo.students_over_limit(db, p.id, 0), key=str) == sorted(
        [a.id, b.id, c.id, d.id], key=str
    )
    changed = repo.withdraw_pending_of(db, p.id, [a.id], NOW)  # only a, to see the filter
    assert [x.id for x in changed] == [pend.id]
    assert (changed[0].sender_id, changed[0].receiver_id) == (a.id, c.id)
    assert repo.get_by_id(db, acc.id).status == "accepted"  # D12: accepted kept
    assert repo.get_by_id(db, other.id).status == "pending"
    assert repo.withdraw_pending_of(db, p.id, [], NOW) == []


def test_requests_off_withdraws_pending_and_accepted_keeps_accept_time(world):
    db, p, a, b, c, d = world
    acc = _send(db, p, a, b)
    repo.answer(db, acc.id, "accepted", NOW)
    pend = _send(db, p, c, d)
    dec = _send(db, p, c, a)
    repo.answer(db, dec.id, "declined", NOW)
    changed = repo.withdraw_all(db, p.id, NOW + timedelta(hours=5))
    assert {x.id: x.old_status for x in changed} == {acc.id: "accepted", pend.id: "pending"}
    assert repo.get_by_id(db, acc.id).answered_at == NOW
    assert repo.get_by_id(db, pend.id).answered_at == NOW + timedelta(hours=5)
    assert repo.get_by_id(db, dec.id).status == "declined"
    assert repo.links_used(db, p.id, a.id) == 0


def test_removed_student_loses_all_their_requests_req40(world):
    db, p, a, b, c, d = world
    acc = _send(db, p, b, a)
    repo.answer(db, acc.id, "accepted", NOW)
    pend = _send(db, p, a, c)
    other = _send(db, p, c, d)
    changed = repo.withdraw_for_student(db, p.id, a.id, NOW)
    assert {x.id for x in changed} == {acc.id, pend.id}
    assert repo.get_by_id(db, other.id).status == "pending"
