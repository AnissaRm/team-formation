"""Migration 0001: reversibility and one violation test per database constraint.

Run:  TEST_DATABASE_URL=postgresql+psycopg://user:pass@localhost/tf_test pytest tests/db
The database named in TEST_DATABASE_URL is wiped (downgrade base) before the run.
"""

from __future__ import annotations

import hashlib
import os
import uuid
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import DBAPIError, IntegrityError

BACKEND = Path(__file__).resolve().parents[2]
URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")

EXPECTED_TABLES = {
    "users",
    "auth_tokens",
    "skills",
    "team_roles",
    "profiles",
    "profile_versions",
    "projects",
    "project_skill_reqs",
    "project_role_reqs",
    "class_list_entries",
    "profile_snapshots",
    "teammate_requests",
    "team_configurations",
    "teams",
    "team_members",
    "generation_runs",
    "notifications",
    "idempotency_keys",
}


def _alembic() -> Config:
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "migrations"))
    os.environ["DATABASE_URL"] = URL
    return cfg


@pytest.fixture(scope="session")
def engine():
    cfg = _alembic()
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")
    eng = create_engine(URL)
    yield eng
    eng.dispose()


@pytest.fixture()
def db(engine):
    """One connection per test; everything is rolled back at the end."""
    with engine.connect() as conn:
        tx = conn.begin()
        yield conn
        tx.rollback()


def violates(conn, sql: str, params: dict | None = None, error=IntegrityError) -> None:
    """Assert that the statement is rejected by the database."""
    sp = conn.begin_nested()
    with pytest.raises(error):
        conn.execute(text(sql), params or {})
    sp.rollback()


def one(conn, sql: str, **params):
    return conn.execute(text(sql), params).scalar_one()


# ------------------------------------------------------------------ helpers
def user(conn, email: str, role: str = "student") -> uuid.UUID:
    return one(
        conn,
        "INSERT INTO users (email, password_hash, full_name, role) "
        "VALUES (:e, '$2b$12$hash', 'Name', :r) RETURNING id",
        e=email,
        r=role,
    )


def project(conn, instructor: uuid.UUID, **over) -> uuid.UUID:
    vals = {"min": 3, "max": 5} | over
    return one(
        conn,
        "INSERT INTO projects (instructor_id, title, course_name, min_team_size, max_team_size, "
        "lock_at) VALUES (:i, 'P', 'SE', :min, :max, now() + interval '7 days') RETURNING id",
        i=instructor,
        **vals,
    )


def entry(conn, project_id, email) -> uuid.UUID:
    return one(
        conn,
        "INSERT INTO class_list_entries (project_id, email) VALUES (:p, :e) RETURNING id",
        p=project_id,
        e=email,
    )


def config(conn, project_id, kind="draft") -> uuid.UUID:
    return one(
        conn,
        "INSERT INTO team_configurations (project_id, kind) VALUES (:p, :k) RETURNING id",
        p=project_id,
        k=kind,
    )


def team(conn, config_id, number) -> uuid.UUID:
    return one(
        conn,
        "INSERT INTO teams (configuration_id, number) VALUES (:c, :n) RETURNING id",
        c=config_id,
        n=number,
    )


@pytest.fixture()
def base(db):
    inst = user(db, "hoca@medipol.edu.tr", "instructor")
    a = user(db, "a@std.medipol.edu.tr")
    b = user(db, "b@std.medipol.edu.tr")
    return {"inst": inst, "a": a, "b": b, "project": project(db, inst)}


# --------------------------------------------------------- migration itself
def test_upgrade_creates_every_contract_table(engine):
    assert set(inspect(engine).get_table_names()) >= EXPECTED_TABLES


def test_downgrade_and_upgrade_again(engine):
    cfg = _alembic()
    engine.dispose()
    command.downgrade(cfg, "base")
    assert set(inspect(engine).get_table_names()) <= {"alembic_version"}
    command.upgrade(cfg, "head")
    assert set(inspect(engine).get_table_names()) >= EXPECTED_TABLES


# ----------------------------------------------- constraints from the DBA tab
def test_req4_one_account_per_email_ignoring_case(db):
    user(db, "Ali@std.medipol.edu.tr")
    violates(
        db,
        "INSERT INTO users (email, password_hash, full_name, role) "
        "VALUES ('ali@STD.medipol.edu.tr', 'h', 'n', 'student')",
    )


def test_req34_skill_and_role_names_unique_ignoring_case_and_spaces(db):
    for table in ("skills", "team_roles"):
        db.execute(text(f"INSERT INTO {table} (name) VALUES ('Machine Learning')"))
        violates(db, f"INSERT INTO {table} (name) VALUES ('  machine   LEARNING ')")


def test_req31_student_on_class_list_once_ignoring_case(db, base):
    entry(db, base["project"], "x@std.medipol.edu.tr")
    violates(
        db,
        "INSERT INTO class_list_entries (project_id, email) VALUES (:p, 'X@std.medipol.edu.tr')",
        {"p": base["project"]},
    )


def test_req23_one_open_request_per_unordered_pair(db, base):
    p, a, b = base["project"], base["a"], base["b"]
    db.execute(
        text(
            "INSERT INTO teammate_requests (project_id, sender_id, receiver_id) VALUES (:p, :a, :b)"
        ),
        {"p": p, "a": a, "b": b},
    )
    # Reverse direction is the same pair.
    violates(
        db,
        "INSERT INTO teammate_requests (project_id, sender_id, receiver_id) VALUES (:p, :b, :a)",
        {"p": p, "a": a, "b": b},
    )
    # Once closed, a new request between the pair is allowed by the database.
    db.execute(
        text(
            "UPDATE teammate_requests SET status = 'declined', answered_at = now() WHERE "
            "project_id = :p"
        ),
        {"p": p},
    )
    db.execute(
        text(
            "INSERT INTO teammate_requests (project_id, sender_id, receiver_id) VALUES (:p, :b, :a)"
        ),
        {"p": p, "a": a, "b": b},
    )


def test_request_not_to_oneself(db, base):
    violates(
        db,
        "INSERT INTO teammate_requests (project_id, sender_id, receiver_id) VALUES (:p, :a, :a)",
        {"p": base["project"], "a": base["a"]},
    )


def test_request_answered_at_matches_status(db, base):
    violates(
        db,
        "INSERT INTO teammate_requests (project_id, sender_id, receiver_id, status) "
        "VALUES (:p, :a, :b, 'accepted')",
        {"p": base["project"], "a": base["a"], "b": base["b"]},
    )


def test_req59_student_in_one_team_per_configuration(db, base):
    c = config(db, base["project"])
    t1, t2 = team(db, c, 1), team(db, c, 2)
    e = entry(db, base["project"], "s@std.medipol.edu.tr")
    db.execute(
        text("INSERT INTO team_members (configuration_id, team_id, entry_id) VALUES (:c, :t, :e)"),
        {"c": c, "t": t1, "e": e},
    )
    violates(
        db,
        "INSERT INTO team_members (configuration_id, team_id, entry_id) VALUES (:c, :t, :e)",
        {"c": c, "t": t2, "e": e},
    )


def test_team_member_team_must_belong_to_its_configuration(db, base):
    c1 = one(
        db,
        "INSERT INTO team_configurations (project_id, kind) VALUES (:p, 'draft') RETURNING id",
        p=base["project"],
    )
    c2 = config(db, base["project"], "alternative")
    other_team = team(db, c2, 1)
    e = entry(db, base["project"], "s@std.medipol.edu.tr")
    violates(
        db,
        "INSERT INTO team_members (configuration_id, team_id, entry_id) VALUES (:c, :t, :e)",
        {"c": c1, "t": other_team, "e": e},
    )


def test_generate_teams_5b_one_running_generation_per_project(db, base):
    db.execute(
        text("INSERT INTO generation_runs (project_id, kind) VALUES (:p, 'generate')"),
        {"p": base["project"]},
    )
    violates(
        db,
        "INSERT INTO generation_runs (project_id, kind) VALUES (:p, 'alternatives')",
        {"p": base["project"]},
    )


def test_req36_team_size_rule(db, base):
    for lo, hi in ((0, 4), (6, 5)):
        violates(
            db,
            "INSERT INTO projects (instructor_id, title, course_name, min_team_size, "
            "max_team_size, "
            "lock_at) VALUES (:i, 'P', 'SE', :lo, :hi, now())",
            {"i": base["inst"], "lo": lo, "hi": hi},
        )


def test_one_draft_or_published_configuration_per_project(db, base):
    config(db, base["project"], "draft")
    config(db, base["project"], "alternative")
    config(db, base["project"], "alternative")
    for kind in ("draft", "published"):
        violates(
            db,
            "INSERT INTO team_configurations (project_id, kind) VALUES (:p, :k)",
            {"p": base["project"], "k": kind},
        )


# ---------------------------------------------------------- further rules
def test_profile_versions_are_immutable(db, base):
    prof = one(db, "INSERT INTO profiles (student_id) VALUES (:s) RETURNING id", s=base["a"])
    v = one(
        db,
        "INSERT INTO profile_versions (profile_id, version_no, is_complete, slots) "
        "VALUES (:p, 1, true, '[8, 14, 159]') RETURNING id",
        p=prof,
    )
    violates(
        db,
        "UPDATE profile_versions SET is_complete = false WHERE id = :v",
        {"v": v},
        error=DBAPIError,
    )
    violates(db, "DELETE FROM profile_versions WHERE id = :v", {"v": v}, error=DBAPIError)


def test_profile_current_version_must_be_its_own(db, base):
    pa = one(db, "INSERT INTO profiles (student_id) VALUES (:s) RETURNING id", s=base["a"])
    pb = one(db, "INSERT INTO profiles (student_id) VALUES (:s) RETURNING id", s=base["b"])
    vb = one(
        db,
        "INSERT INTO profile_versions (profile_id, version_no, is_complete) "
        "VALUES (:p, 1, true) RETURNING id",
        p=pb,
    )
    violates(db, "UPDATE profiles SET current_version_id = :v WHERE id = :p", {"v": vb, "p": pa})
    db.execute(
        text("UPDATE profiles SET current_version_id = :v WHERE id = :p"), {"v": vb, "p": pb}
    )


def test_one_profile_per_student(db, base):
    db.execute(text("INSERT INTO profiles (student_id) VALUES (:s)"), {"s": base["a"]})
    violates(db, "INSERT INTO profiles (student_id) VALUES (:s)", {"s": base["a"]})


@pytest.mark.parametrize("slots", ["[7]", "[22]", "[166]", "[168]", "[-1]", '["14"]', '{"a": 1}'])
def test_slots_inside_grid_d3(db, base, slots):
    prof = one(db, "INSERT INTO profiles (student_id) VALUES (:s) RETURNING id", s=base["a"])
    violates(
        db,
        "INSERT INTO profile_versions (profile_id, version_no, is_complete, slots) "
        "VALUES (:p, 1, true, CAST(:slots AS jsonb))",
        {"p": prof, "slots": slots},
    )


def test_sec6_tokens_stored_only_as_sha256(db, base):
    good = hashlib.sha256(b"token").hexdigest()
    db.execute(
        text(
            "INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at) "
            "VALUES (:u, 'verify', :h, now())"
        ),
        {"u": base["a"], "h": good},
    )
    violates(
        db,
        "INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at) "
        "VALUES (:u, 'reset', 'plain-token-value', now())",
        {"u": base["a"]},
    )


def test_complete_snapshot_needs_a_version(db, base):
    e = entry(db, base["project"], "s@std.medipol.edu.tr")
    violates(
        db,
        "INSERT INTO profile_snapshots (entry_id, taken_at, is_complete) VALUES (:e, now(), true)",
        {"e": e},
    )
    db.execute(
        text(
            "INSERT INTO profile_snapshots (entry_id, taken_at, is_complete) VALUES (:e, now(), "
            "false)"
        ),
        {"e": e},
    )


@pytest.mark.parametrize(
    "sql",
    [
        "INSERT INTO users (email, password_hash, full_name, role) VALUES ('z@x', 'h', 'n', "
        "'admin')",
        "INSERT INTO teammate_requests (project_id, sender_id, receiver_id, status) VALUES (:p, "
        ":a, :b, 'lost')",
        "INSERT INTO team_configurations (project_id, kind) VALUES (:p, 'final')",
        "INSERT INTO notifications (user_id, type) VALUES (:a, 'hello')",
        "INSERT INTO generation_runs (project_id, kind, status) VALUES (:p, 'generate', 'done')",
    ],
)
def test_enum_values_are_checked(db, base, sql):
    violates(db, sql, {"p": base["project"], "a": base["a"], "b": base["b"]})


def test_requests_enabled_needs_max_links(db, base):
    violates(
        db, "UPDATE projects SET requests_enabled = true WHERE id = :p", {"p": base["project"]}
    )
    db.execute(
        text("UPDATE projects SET requests_enabled = true, max_links = 3 WHERE id = :p"),
        {"p": base["project"]},
    )


def test_project_cannot_be_published_before_lock(db, base):
    violates(db, "UPDATE projects SET published_at = now() WHERE id = :p", {"p": base["project"]})


def test_deleting_a_project_removes_its_data(db, base):
    """Supports the D13 / SEC-5 deletion script."""
    p = base["project"]
    e = entry(db, p, "s@std.medipol.edu.tr")
    c = config(db, p)
    t = team(db, c, 1)
    db.execute(text("INSERT INTO team_members VALUES (:c, :t, :e)"), {"c": c, "t": t, "e": e})
    db.execute(
        text(
            "INSERT INTO notifications (user_id, type, project_id) VALUES (:a, "
            "'teams_published', :p)"
        ),
        {"a": base["a"], "p": p},
    )
    db.execute(text("DELETE FROM projects WHERE id = :p"), {"p": p})
    for table in (
        "class_list_entries",
        "team_configurations",
        "teams",
        "team_members",
        "notifications",
    ):
        assert one(db, f"SELECT count(*) FROM {table}") == 0


def test_req22_no_resend_in_same_direction_unless_withdrawn(db, base):
    p, a, b = base["project"], base["a"], base["b"]
    send = (
        "INSERT INTO teammate_requests (project_id, sender_id, receiver_id) VALUES (:p, :s, "
        ":r) RETURNING id"
    )
    close = "UPDATE teammate_requests SET status = :st, answered_at = now() WHERE id = :id"
    for status in ("declined", "cancelled", "expired"):
        sp = db.begin_nested()
        rid = one(db, send, p=p, s=a, r=b)
        db.execute(text(close), {"st": status, "id": rid})
        violates(db, send, {"p": p, "s": a, "r": b})  # same direction: blocked
        one(db, send, p=p, s=b, r=a)  # other direction: allowed
        sp.rollback()
    rid = one(db, send, p=p, s=a, r=b)
    db.execute(text(close), {"st": "withdrawn", "id": rid})
    one(db, send, p=p, s=a, r=b)  # after withdrawal: allowed


def test_on_delete_restrict_outside_project_tree(db, base):
    """Users, shared lists and profile versions are never removed by a cascade."""
    violates(db, "DELETE FROM users WHERE id = :i", {"i": base["inst"]})
    skill = one(db, "INSERT INTO skills (name) VALUES ('SQL') RETURNING id")
    db.execute(
        text("INSERT INTO project_skill_reqs VALUES (:p, :s, 'beginner', 1)"),
        {"p": base["project"], "s": skill},
    )
    violates(db, "DELETE FROM skills WHERE id = :s", {"s": skill})
    e = entry(db, base["project"], "a@std.medipol.edu.tr")
    db.execute(
        text("UPDATE class_list_entries SET student_id = :a WHERE id = :e"),
        {"a": base["a"], "e": e},
    )
    violates(db, "DELETE FROM users WHERE id = :a", {"a": base["a"]})


def test_removing_a_class_list_entry_removes_its_snapshot_and_membership(db, base):
    p = base["project"]
    e = entry(db, p, "s@std.medipol.edu.tr")
    db.execute(
        text(
            "INSERT INTO profile_snapshots (entry_id, taken_at, is_complete) VALUES (:e, now(), "
            "false)"
        ),
        {"e": e},
    )
    c = config(db, p)
    t = team(db, c, 1)
    db.execute(text("INSERT INTO team_members VALUES (:c, :t, :e)"), {"c": c, "t": t, "e": e})
    db.execute(text("DELETE FROM class_list_entries WHERE id = :e"), {"e": e})
    assert one(db, "SELECT count(*) FROM profile_snapshots") == 0
    assert one(db, "SELECT count(*) FROM team_members") == 0


@pytest.mark.parametrize(
    "email, role",
    [
        ("a@medipol.edu.tr", "student"),  # instructor domain, student role
        ("a@std.medipol.edu.tr", "instructor"),  # student domain, instructor role
        ("a@evil-medipol.edu.tr", "student"),  # look-alike domain
        ("a@std.medipol.edu.tr.evil.com", "student"),  # domain must end the address
        ("a@gmail.com", "instructor"),
    ],
)
def test_req2_role_must_match_email_domain(db, email, role):
    violates(
        db,
        "INSERT INTO users (email, password_hash, full_name, role) VALUES (:e, 'h', 'n', :r)",
        {"e": email, "r": role},
    )


def test_req2_matching_domains_accepted_ignoring_case(db):
    user(db, "Ayse@STD.Medipol.edu.tr", "student")
    user(db, "Hoca@MEDIPOL.EDU.TR", "instructor")


@pytest.mark.parametrize(
    "email", ["x@medipol.edu.tr", "x@gmail.com", "x@evil-std.medipol.edu.tr", "@std.medipol.edu.tr"]
)
def test_req31_class_list_accepts_only_student_addresses(db, base, email):
    violates(
        db,
        "INSERT INTO class_list_entries (project_id, email) VALUES (:p, :e)",
        {"p": base["project"], "e": email},
    )
    entry(db, base["project"], "Y@STD.medipol.edu.tr")
