"""G3 API flow across projects, class lists, teammate requests and notifications."""

from datetime import timedelta
from uuid import uuid4

import pytest

from app.db.repositories import catalog, profiles


@pytest.mark.parametrize(
    ("action", "status", "notice", "links_used"),
    [
        ("accept", "accepted", "request_accepted", 1),
        ("decline", "declined", "request_declined", 0),
        ("cancel", "cancelled", "request_cancelled", 0),
    ],
)
def test_enrolled_students_exchange_requests(
    client, db_session, user_factory, login_as, movable_clock, action, status, notice, links_used
):
    """REQ-6, 18, 24, 25, 31: each student sees the project and the outcome of the exchange."""
    owner = user_factory(role="instructor")
    sender, receiver = user_factory(), user_factory()
    skill, _ = catalog.find_or_create_skill(db_session, "Python")
    profile = profiles.ProfileData(
        skills={skill.id: "intermediate"},
        role_ids=frozenset(),
        slots=frozenset({18, 19}),
        has_experience=False,
    )
    for student in (sender, receiver):
        profiles.save_version(db_session, student.id, profile, movable_clock.now())

    login_as(owner)
    created = client.post(
        "/api/v1/projects",
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "title": "G3 project",
            "courseName": "SE",
            "minTeamSize": 2,
            "maxTeamSize": 4,
            "lockAt": (movable_clock.now() + timedelta(days=1)).isoformat(),
            "requestsEnabled": True,
            "maxLinks": 1,
        },
    )
    assert created.status_code == 201, created.text
    project_id = created.json()["id"]
    project_url = f"/api/v1/projects/{project_id}"
    added = client.post(f"{project_url}/class-list", json={"emails": [sender.email, receiver.email]})
    assert added.status_code == 200, added.text
    assert added.json() == {"added": 2, "duplicates": 0, "invalid": []}

    for student in (sender, receiver):
        login_as(student)
        response = client.get("/api/v1/projects")
        assert response.status_code == 200, response.text
        assert [item["id"] for item in response.json()] == [project_id]

    requests_url = f"{project_url}/teammate-requests"
    login_as(sender)
    sent = client.post(requests_url, json={"receiverId": str(receiver.id)})
    assert sent.status_code == 201, sent.text
    request_id = sent.json()["id"]
    assert sent.json()["status"] == "pending"
    login_as(receiver)
    inbox = client.get("/api/v1/notifications").json()["items"]
    assert [(n["type"], n["projectId"]) for n in inbox if n["type"] == "request_received"] == [
        ("request_received", project_id)
    ]

    login_as(sender if action == "cancel" else receiver)
    answered = client.post(f"/api/v1/teammate-requests/{request_id}/{action}")
    assert answered.status_code == 200, answered.text
    assert answered.json()["status"] == status
    for student, direction in ((sender, "sent"), (receiver, "received")):
        login_as(student)
        mine = client.get(requests_url).json()
        assert mine["linksUsed"] == links_used
        assert [(item["id"], item["status"]) for item in mine[direction]] == [(request_id, status)]
    login_as(receiver if action == "cancel" else sender)
    inbox = client.get("/api/v1/notifications").json()["items"]
    assert [(n["type"], n["projectId"]) for n in inbox if n["type"] == notice] == [
        (notice, project_id)
    ]
