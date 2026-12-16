"""Modify Teams through HTTP, including preview, revision checks and replay."""

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.config import get_settings
from app.core.security import create_session_token
from app.db.models import (
    IdempotencyKey,
    Notification,
    ProfileSnapshot,
    Project,
    ProjectSkillReq,
    Skill,
    User,
)
from app.db.repositories import configurations, profiles, projects
from app.main import create_app
from app.modules.notifications import service as notifications


@pytest.fixture
def draft(db_session, project_factory, user_factory, login_as, movable_clock):
    owner = user_factory(role="instructor")
    project = project_factory(instructor=owner, min_team_size=2, max_team_size=2)
    emails = [f"member{i}@std.medipol.edu.tr" for i in range(5)]
    student = user_factory(email=emails[0])
    entries = projects.add_class_list_entries(db_session, project.id, emails)
    skill = Skill(name="Python")
    db_session.add(skill)
    db_session.flush()
    version, _ = profiles.save_version(
        db_session,
        student.id,
        profiles.ProfileData(
            skills={skill.id: "advanced"},
            role_ids=frozenset(),
            slots=frozenset({12}),
            has_experience=True,
        ),
        movable_clock.now(),
    )
    db_session.add_all(
        [
            ProfileSnapshot(
                entry_id=entries[0].id,
                profile_version_id=version.id,
                taken_at=movable_clock.now(),
                is_complete=True,
            ),
            ProjectSkillReq(
                project_id=project.id, skill_id=skill.id, min_level="intermediate", members_needed=1
            ),
        ]
    )
    ids = [e.id for e in entries]
    configurations.replace_draft(db_session, project.id, [ids[:2], ids[2:4]])
    login_as(owner)
    return f"/api/v1/projects/{project.id}/teams"


def test_move_preview_evaluates_both_teams_without_saving(client, draft):
    before = client.get(draft).json()
    source, target = before["teams"]
    moved = source["members"][0]["entryId"]
    body = {
        "operation": {"type": "move", "entryId": moved, "toTeamId": target["id"]},
        "baseRevision": before["revision"],
    }
    response = client.post(draft + "/changes/preview", json=body)
    assert response.status_code == 200, response.text
    preview = response.json()
    assert preview["baseRevision"] == before["revision"]
    assert preview["unplacedEntries"] == before["unplacedEntries"]
    assert [t["evaluation"]["skills"][0]["status"] for t in before["teams"]] == [
        "covered",
        "missing",
    ]
    assert [t["evaluation"]["skills"][0]["status"] for t in preview["changedTeams"]] == [
        "missing",
        "covered",
    ]
    assert [
        (t["id"], t["evaluation"]["size"], t["evaluation"]["sizeStatus"])
        for t in preview["changedTeams"]
    ] == [(source["id"], 1, "below_min"), (target["id"], 3, "above_max")]
    assert {w["teamId"] for w in preview["warnings"] if w["kind"] == "size"} == {
        source["id"],
        target["id"],
    }
    assert client.get(draft).json() == before


def test_save_acknowledgement_revision_and_replay(client, draft):
    before = client.get(draft).json()
    source, target = before["teams"]
    moved = source["members"][0]["entryId"]
    body = {
        "operation": {"type": "move", "entryId": moved, "toTeamId": target["id"]},
        "baseRevision": before["revision"],
    }
    headers = {"Idempotency-Key": str(uuid4())}
    url = draft + "/changes"
    refused = client.post(url, json=body, headers=headers)
    assert (refused.status_code, refused.json()["error"]["code"]) == (
        409,
        "WARNINGS_NOT_ACKNOWLEDGED",
    )
    assert client.get(draft).json() == before
    body["acknowledgeWarnings"] = True
    response = client.post(url, json=body, headers=headers)
    assert response.status_code == 200, response.text
    saved = response.json()
    assert saved["revision"] == before["revision"] + 1
    assert saved["notificationFailed"] is False
    assert [t["evaluation"]["size"] for t in saved["teams"]] == [1, 3]
    assert moved in [m["entryId"] for m in saved["teams"][1]["members"]]
    assert client.post(url, json=body, headers=headers).json() == saved
    stale = client.post(url, json=body, headers={"Idempotency-Key": str(uuid4())})
    assert (stale.status_code, stale.json()["error"]["code"]) == (409, "STALE_REVISION")
    assert client.get(draft).json() == {k: v for k, v in saved.items() if k != "notificationFailed"}


@pytest.mark.parametrize("kind", ["swap", "place"])
def test_swap_and_place_use_entry_ids(client, draft, kind):
    before = client.get(draft).json()
    a, b = before["teams"]
    if kind == "swap":
        first, second = a["members"][0]["entryId"], b["members"][0]["entryId"]
        op = {"type": "swap", "entryIdA": first, "entryIdB": second}
    else:
        first = before["unplacedEntries"][0]["entryId"]
        op = {"type": "place", "entryId": first, "toTeamId": b["id"]}
    body = {"baseRevision": before["revision"], "operation": op}
    preview = client.post(draft + "/changes/preview", json=body)
    assert preview.status_code == 200, preview.text
    changed = preview.json()["changedTeams"]
    assert [t["id"] for t in changed] == ([a["id"], b["id"]] if kind == "swap" else [b["id"]])
    saved = client.post(
        draft + "/changes",
        json={**body, "acknowledgeWarnings": True},
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert saved.status_code == 200, saved.text
    after = client.get(draft).json()
    assert after["revision"] == before["revision"] + 1
    assert first in [m["entryId"] for m in after["teams"][1]["members"]]
    if kind == "swap":
        assert second in [m["entryId"] for m in after["teams"][0]["members"]]
    else:
        assert after["unplacedEntries"] == []
    changed_ids = {team["id"] for team in changed}
    assert [t for t in after["teams"] if t["id"] in changed_ids] == changed


def test_invalid_operations_return_422_and_save_nothing(client, draft):
    before = client.get(draft).json()
    a, b = before["teams"]
    first, second = [m["entryId"] for m in a["members"]]
    for op in [
        {"type": "move", "entryId": first, "toTeamId": a["id"]},
        {"type": "place", "entryId": first, "toTeamId": b["id"]},
        {"type": "move", "entryId": str(uuid4()), "toTeamId": b["id"]},
        {"type": "move", "entryId": first, "toTeamId": str(uuid4())},
        {"type": "swap", "entryIdA": first, "entryIdB": second},
    ]:
        for path in ("/changes/preview", "/changes"):
            response = client.post(
                draft + path,
                headers={"Idempotency-Key": str(uuid4())},
                json={"baseRevision": before["revision"], "operation": op},
            )
            assert (response.status_code, response.json()) == (
                422,
                {"error": {"code": "INVALID_CHANGE"}},
            )
    assert client.get(draft).json() == before


def test_owner_only_and_no_draft(client, login_as, user_factory, project_factory):
    owner = user_factory(role="instructor")
    project = project_factory(instructor=owner)
    body = {
        "baseRevision": 1,
        "operation": {"type": "swap", "entryIdA": str(uuid4()), "entryIdB": str(uuid4())},
    }
    for path in ("/changes/preview", "/changes"):
        url = f"/api/v1/projects/{project.id}/teams{path}"
        headers = {"Idempotency-Key": str(uuid4())}
        client.cookies.clear()
        assert client.post(url, json=body, headers=headers).status_code == 401
        login_as(user_factory())
        assert client.post(url, json=body, headers=headers).status_code == 403
        login_as(user_factory(role="instructor"))
        assert client.post(url, json=body, headers=headers).status_code == 404
        login_as(owner)
        r = client.post(url, json=body, headers=headers)
        assert (r.status_code, r.json()) == (409, {"error": {"code": "NO_DRAFT"}})


@pytest.fixture
def published(db_engine):
    """Independent request transactions and real post-commit notification sessions."""
    with Session(db_engine, expire_on_commit=False) as db, db.begin():
        accounts = [
            User(
                email=f"{uuid4()}@{domain}",
                role=role,
                full_name=role,
                password_hash="unused",
                status="active",
            )
            for domain, role in [("medipol.edu.tr", "instructor")]
            + [("std.medipol.edu.tr", "student")] * 4
        ]
        db.add_all(accounts)
        db.flush()
        owner, *students = accounts
        project = Project(
            instructor_id=owner.id,
            title="Published",
            course_name="SE",
            min_team_size=1,
            max_team_size=4,
            lock_at=clock.now() - timedelta(days=1),
            locked_at=clock.now(),
            published_at=clock.now(),
        )
        db.add(project)
        db.flush()
        entries = projects.add_class_list_entries(db, project.id, [s.email for s in students])
        ids = [e.id for e in entries]
        cfg = configurations.replace_draft(db, project.id, [ids[:2], ids[2:3], ids[3:]])
        cfg.kind = "published"
        teams = configurations.get_teams(db, cfg.id)
        body = {
            "baseRevision": 1,
            "operation": {
                "type": "move",
                "entryId": str(ids[0]),
                "toTeamId": str(teams[1].team_id),
            },
        }
        recipients = {entries[0].student_id: 2, entries[1].student_id: 1, entries[2].student_id: 2}

    try:
        yield project.id, owner.id, body, recipients
    finally:
        with Session(db_engine) as db, db.begin():
            db.execute(delete(Notification).where(Notification.project_id == project.id))
            db.execute(delete(IdempotencyKey).where(IdempotencyKey.user_id == owner.id))
            db.execute(delete(Project).where(Project.id == project.id))
            db.execute(delete(User).where(User.id.in_([a.id for a in accounts])))


@pytest.mark.parametrize("scenario", ["same_key", "competing_edits", "notification_failure"])
def test_published_save_concurrent_retries_and_delivery(
    db_engine, published, monkeypatch, scenario
):
    project_id, owner_id, body, expected_recipients = published
    if scenario == "notification_failure":
        original_create = notifications.repository.create

        def fail_after_write(db, **values):
            original_create(db, **values)
            raise RuntimeError("notification delivery failed")

        monkeypatch.setattr(notifications.repository, "create", fail_after_write)

    url = f"/api/v1/projects/{project_id}/teams/changes"
    key = str(uuid4())
    keys = (key, str(uuid4()) if scenario == "competing_edits" else key)
    start = Barrier(2)
    app = create_app()

    def send(key):
        with TestClient(
            app, cookies={get_settings().session_cookie_name: create_session_token(owner_id, "unused")}
        ) as c:
            start.wait(timeout=15)
            r = c.post(
                url, json=body, headers={"X-Requested-With": "fetch", "Idempotency-Key": key}
            )
            return r.status_code, r.json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(send, keys))
    if scenario == "competing_edits":
        assert sorted(code for code, _ in outcomes) == [200, 409]
        assert (
            next(result for code, result in outcomes if code == 409)["error"]["code"]
            == "STALE_REVISION"
        )
    else:
        assert outcomes[0] == outcomes[1]
    result = next(result for code, result in outcomes if code == 200)
    assert result["notificationFailed"] == (scenario == "notification_failure")
    assert result["revision"] == 2
    with Session(db_engine) as db:
        cfg = configurations.get_current(db, project_id)
        assert cfg.revision == 2
        assert [len(row.entry_ids) for row in configurations.get_teams(db, cfg.id)] == [1, 2, 1]
        rows = db.scalars(select(Notification).where(Notification.project_id == project_id)).all()
        if scenario == "notification_failure":
            assert rows == []
        else:
            assert len(rows) == len(expected_recipients)
            assert {r.user_id: r.payload["teamNumber"] for r in rows} == expected_recipients
            assert all(r.type == "team_changed" for r in rows)
