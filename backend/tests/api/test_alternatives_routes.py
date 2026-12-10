"""Compare and select alternatives, including project scoping and explicit confirmation."""

from uuid import uuid4

from app.db.repositories import configurations, projects
from app.modules.generation.router import get_job_starter


def test_compare_details_confirm_and_replace(
    client, db_session, project_factory, user_factory, login_as
):
    owner = user_factory(role="instructor")
    project = project_factory(instructor=owner)
    other = project_factory(instructor=owner)
    login_as(owner)
    base = f"/api/v1/projects/{project.id}"
    url = base + "/alternatives"
    assert client.get(url).json() == {"error": {"code": "NO_DRAFT"}}
    entries = projects.add_class_list_entries(
        db_session, project.id, [f"std{i}@std.medipol.edu.tr" for i in range(4)]
    )
    a, b, c, d = [e.id for e in entries]
    draft = configurations.replace_draft(db_session, project.id, [[a, b], [c, d]])
    alts = configurations.replace_alternatives(
        db_session, project.id, [[[a, c], [b, d]], [[a, d], [b, c]]]
    )
    original = client.get(base + "/teams").json()
    compare = client.get(url).json()
    assert compare["draft"] == {
        "configurationId": str(draft.id),
        "kind": "draft",
        "summary": original["summary"],
    }
    assert [x["configurationId"] for x in compare["alternatives"]] == [str(x.id) for x in alts]
    chosen = url + "/" + str(alts[0].id)
    before = client.get(chosen).json()
    assert before["summary"] == compare["alternatives"][0]["summary"]
    assert client.get(f"/api/v1/projects/{other.id}/alternatives/{alts[0].id}").status_code == 404
    assert client.get(f"{url}/{draft.id}").status_code == 404
    for body in [{}, {"confirmReplace": False}, {"confirmReplace": "true"}]:
        assert client.post(chosen + "/select", json=body).status_code == 422
    assert client.get(base + "/teams").json() == original
    saved = client.post(chosen + "/select", json={"confirmReplace": True})
    assert saved.status_code == 200, saved.text
    new = saved.json()
    assert new["revision"] == original["revision"] + 1
    assert new["kind"] == "draft"
    assert [t["members"] for t in new["teams"]] == [t["members"] for t in before["teams"]]
    assert client.get(base + "/teams").json() == new
    assert client.get(url).json()["alternatives"] == []
    assert client.post(chosen + "/select", json={"confirmReplace": True}).status_code == 404


def test_start_poll_and_access(app, client, db_session, project_factory, user_factory, login_as):
    owner = user_factory(role="instructor")
    project = project_factory(instructor=owner, min_team_size=2, max_team_size=2)
    base = f"/api/v1/projects/{project.id}"

    def actions():
        return [
            client.get(base + "/alternatives"),
            client.get(base + f"/alternatives/{uuid4()}"),
            client.post(base + f"/alternatives/{uuid4()}/select", json={"confirmReplace": True}),
            client.post(base + "/alternative-runs"),
        ]

    for role, expected in [("student", 403), ("instructor", 404)]:
        login_as(user_factory(role=role))
        assert [r.status_code for r in actions()] == [expected] * 4
    login_as(owner)
    assert client.post(base + "/alternative-runs").json()["error"]["code"] == "NO_DRAFT"
    entries = projects.add_class_list_entries(
        db_session, project.id, [f"member{i}@std.medipol.edu.tr" for i in range(4)]
    )
    ids = [e.id for e in entries]
    configurations.replace_draft(db_session, project.id, [ids[:2], ids[2:]])

    class DeferredStarter:
        def start(self, session, run_id):
            self.run_id = run_id

    starter = DeferredStarter()
    app.dependency_overrides[get_job_starter] = lambda: starter
    try:
        started = client.post(base + "/alternative-runs")
        assert started.status_code == 202, started.text
        assert started.json() == {"runId": str(starter.run_id)}
        run = client.get(f"/api/v1/generation-runs/{starter.run_id}").json()
        assert (run["kind"], run["status"]) == ("alternatives", "running")
        assert (
            client.post(base + "/alternative-runs").json()["error"]["code"] == "GENERATION_RUNNING"
        )
    finally:
        app.dependency_overrides.pop(get_job_starter)
