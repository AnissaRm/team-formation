"""REQ-7 notification API and helper through the real application and PostgreSQL."""

from datetime import UTC, datetime
from uuid import uuid4

import pytest
from sqlalchemy import func, select

from app.db.models import Notification
from app.modules.notifications.service import notify

ROOT = "/api/v1/notifications"
EVENTS = [
    ("added_to_project", {}),
    ("lock_date_changed", {"newLockAt": "2026-12-01T12:00:00+03:00"}),
    *[
        (kind, {"otherStudentName": "Ayşe"})
        for kind in (
            "request_received",
            "request_accepted",
            "request_declined",
            "request_cancelled",
            "request_expired",
            "request_withdrawn",
        )
    ],
    ("teams_published", {"teamNumber": 2}),
    ("team_changed", {"teamNumber": 3}),
]


@pytest.fixture
def notification_factory(db_session, user_factory, movable_clock):
    def create(user=None, *, kind="added_to_project", payload=None, project_id=None):
        user = user if user is not None else user_factory()
        return notify(
            db_session,
            user.id,
            kind,
            project_id=project_id,
            payload={"projectTitle": "Software Engineering"} if payload is None else payload,
        )

    return create


@pytest.mark.parametrize("kind,extra", EVENTS)
def test_event_payload_round_trip(
    client,
    db_session,
    user_factory,
    project_factory,
    login_as,
    movable_clock,
    kind,
    extra,
):
    user = user_factory()
    project = project_factory()
    payload = {"projectTitle": project.title, **extra}
    created = notify(db_session, user.id, kind, project_id=project.id, payload=payload)
    login_as(user)
    response = client.get(ROOT)
    assert response.status_code == 200
    expected = {**payload}
    if kind == "lock_date_changed":
        expected["newLockAt"] = "2026-12-01T09:00:00Z"
    assert response.json() == {
        "unreadCount": 1,
        "items": [
            {
                "id": str(created.id),
                "type": kind,
                "projectId": str(project.id),
                "payload": expected,
                "createdAt": "2026-11-24T09:00:00Z",
                "readAt": None,
            }
        ],
    }


@pytest.mark.parametrize("role", ["student", "instructor"])
def test_empty_inbox_for_either_role(client, login_as, user_factory, role):
    login_as(user_factory(role=role))
    response = client.get(ROOT)
    assert response.status_code == 200
    assert response.json() == {"unreadCount": 0, "items": []}


def test_list_is_private_newest_first_with_unread_count(
    client,
    user_factory,
    notification_factory,
    login_as,
    movable_clock,
):
    owner, other = user_factory(), user_factory()
    old = notification_factory(owner)
    movable_clock.advance(minutes=1)
    newer = notification_factory(owner)
    notification_factory(other)
    login_as(owner)
    assert client.post(f"{ROOT}/{old.id}/read").status_code == 204
    body = client.get(ROOT).json()
    assert body["unreadCount"] == 1
    assert [item["id"] for item in body["items"]] == [str(newer.id), str(old.id)]
    assert body["items"][0]["projectId"] is None


@pytest.mark.parametrize(
    "method,path",
    [
        ("get", ROOT),
        ("post", f"{ROOT}/{uuid4()}/read"),
        ("post", f"{ROOT}/read-all"),
    ],
)
@pytest.mark.parametrize("status", [None, "pending"])
def test_endpoints_require_active_session(client, login_as, user_factory, method, path, status):
    if status:
        login_as(user_factory(status=status))
    response = getattr(client, method)(path)
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "NOT_AUTHENTICATED"


def test_foreign_and_missing_ids_have_same_404(
    client,
    login_as,
    user_factory,
    notification_factory,
    db_session,
):
    foreign = notification_factory()
    login_as(user_factory())
    responses = [client.post(f"{ROOT}/{key}/read") for key in (foreign.id, uuid4())]
    assert [response.status_code for response in responses] == [404, 404]
    assert responses[0].json() == responses[1].json() == {"error": {"code": "NOT_FOUND"}}
    assert db_session.get(Notification, foreign.id).read_at is None


def test_mark_one_is_idempotent(
    client, login_as, user_factory, notification_factory, movable_clock
):
    user = user_factory()
    notification = notification_factory(user)
    login_as(user)
    path = f"{ROOT}/{notification.id}/read"
    first = client.post(path)
    assert first.status_code == 204
    assert first.content == b""
    timestamp = client.get(ROOT).json()["items"][0]["readAt"]
    movable_clock.advance(hours=1)
    assert client.post(path).status_code == 204
    body = client.get(ROOT).json()
    assert body["unreadCount"] == 0
    assert body["items"][0]["readAt"] == timestamp


def test_mark_all_only_updates_own_unread_rows(
    client,
    login_as,
    user_factory,
    notification_factory,
    movable_clock,
    db_session,
):
    user = user_factory()
    first, second = notification_factory(user), notification_factory(user)
    foreign = notification_factory()
    login_as(user)
    client.post(f"{ROOT}/{first.id}/read")
    first_read = movable_clock.now()
    movable_clock.advance(minutes=5)
    response = client.post(f"{ROOT}/read-all")
    assert response.status_code == 204 and response.content == b""
    assert db_session.get(Notification, first.id).read_at == first_read
    assert db_session.get(Notification, second.id).read_at == movable_clock.now()
    assert db_session.get(Notification, foreign.id).read_at is None
    movable_clock.advance(minutes=5)
    assert client.post(f"{ROOT}/read-all").status_code == 204
    assert client.get(ROOT).json()["unreadCount"] == 0
    assert db_session.get(Notification, second.id).read_at != movable_clock.now()


@pytest.mark.parametrize("all_read", [False, True])
def test_read_requires_fetch_header(
    client,
    login_as,
    user_factory,
    notification_factory,
    db_session,
    all_read,
):
    user = user_factory()
    notification = notification_factory(user)
    login_as(user)
    suffix = "read-all" if all_read else f"{notification.id}/read"
    response = client.post(f"{ROOT}/{suffix}", headers={"X-Requested-With": ""})
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "FORBIDDEN"
    assert db_session.get(Notification, notification.id).read_at is None


def test_invalid_uuid_returns_contract_error(client, login_as, user_factory):
    login_as(user_factory())
    response = client.post(f"{ROOT}/not-a-uuid/read")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


@pytest.mark.parametrize(
    "kind,payload",
    [
        ("email", {"projectTitle": "P"}),
        ("added_to_project", {}),
        ("request_received", {"projectTitle": "P"}),
        ("lock_date_changed", {"projectTitle": "P"}),
        ("teams_published", {"projectTitle": "P"}),
        ("team_changed", {"projectTitle": "P"}),
        ("added_to_project", {"projectTitle": "P", "email": "private@example.com"}),
        ("lock_date_changed", {"projectTitle": "P", "newLockAt": "2026-12-01T12:00:00"}),
    ],
)
def test_invalid_internal_payload_does_not_write(db_session, user_factory, kind, payload):
    user = user_factory()
    with pytest.raises(ValueError):
        notify(db_session, user.id, kind, payload=payload)
    assert db_session.scalar(select(func.count()).select_from(Notification)) == 0


def test_notification_joins_callers_transaction(db_session, db_engine, user_factory, movable_clock):
    user = user_factory()
    with pytest.raises(RuntimeError), db_session.begin_nested():
        created = notify(db_session, user.id, "added_to_project", payload={"projectTitle": "P"})
        assert db_session.get(Notification, created.id) is not None
        with db_engine.connect() as connection:
            assert connection.scalar(select(func.count()).select_from(Notification)) == 0
        raise RuntimeError("calling operation failed")
    assert db_session.scalar(select(func.count()).select_from(Notification)) == 0
    assert movable_clock.now() == datetime(2026, 11, 24, 9, tzinfo=UTC)
