"""Recommendation ranking (REQ-16), without the database. Owner: Sara.

"Ranked by how well they complement the Student and fit the project requirements ...
Experience may be used for ranking but shall never be shown." The formula is the one in
the roadmap's Back-End tab (Sara, Find Teammates):
3 x skills the candidate meets and I do not + 2 x roles they prefer and I do not
+ min(shared slots, project minimum) + 1 if experience is required and exactly one has it.
"""

from uuid import UUID

from app.modules.requests.service import Person, Requirements, rank, rank_score

PY, SQL, JS = UUID(int=1), UUID(int=2), UUID(int=3)
LEAD, DESIGNER = UUID(int=10), UUID(int=11)
EVENING = frozenset({18, 19, 20})


def person(n, skills=None, roles=(), slots=(), experience=False, name=None):
    return Person(
        student_id=UUID(int=100 + n),
        full_name=name or f"Student {n}",
        complete=True,
        skills=skills or {},
        roles=frozenset(roles),
        slots=frozenset(slots),
        has_experience=experience,
    )


def req(skills=(), roles=(), experience=False, hours=0):
    return Requirements(list(skills), list(roles), experience, hours)


def test_three_points_per_required_skill_i_lack():
    """Only at the minimum level, and only for skills the caller does not meet."""
    r = req(skills=[(PY, "intermediate"), (SQL, "beginner")])
    me = person(0, {SQL: "advanced"})
    assert rank_score(me, person(1, {PY: "advanced", SQL: "advanced"}), r) == 3
    assert rank_score(me, person(2, {PY: "beginner"}), r) == 0  # below the level
    assert rank_score(person(3), person(4, {PY: "intermediate", SQL: "beginner"}), r) == 6
    assert rank_score(me, person(5, {JS: "advanced"}), r) == 0  # not required


def test_two_points_per_project_role_i_do_not_prefer():
    r = req(roles=[LEAD, DESIGNER])
    me = person(0, roles=[LEAD])
    assert rank_score(me, person(1, roles=[LEAD, DESIGNER]), r) == 2
    assert rank_score(person(2), person(3, roles=[LEAD, DESIGNER]), r) == 4
    assert rank_score(me, person(4, roles=[UUID(int=99)]), r) == 0  # not a project role


def test_shared_hours_count_up_to_the_project_minimum():
    me = person(0, slots=EVENING)
    other = person(1, slots=EVENING)
    assert rank_score(me, other, req(hours=2)) == 2
    assert rank_score(me, other, req(hours=5)) == 3
    assert rank_score(me, other, req(hours=0)) == 0


def test_one_point_when_experience_is_required_and_exactly_one_has_it():
    """Experience may be used for ranking (REQ-16); it is never shown (SEC-3)."""
    r = req(experience=True)
    assert rank_score(person(0), person(1, experience=True), r) == 1
    assert rank_score(person(0, experience=True), person(1), r) == 1
    assert rank_score(person(0, experience=True), person(1, experience=True), r) == 0
    assert rank_score(person(0), person(1, experience=True), req()) == 0


def test_best_first_ties_by_name():
    r = req(skills=[(PY, "intermediate")], roles=[LEAD], hours=2)
    me = person(0, slots=EVENING)
    python = person(1, {PY: "advanced"}, name="Zeynep")  # 3
    leader = person(2, roles=[LEAD], slots=EVENING, name="Cem")  # 2 + 2
    berk = person(3, slots=EVENING, name="Berk")  # 2
    ayse = person(4, slots=EVENING, name="ayse")  # 2, name sorted without case
    assert [p.full_name for p in rank(me, [berk, python, ayse, leader], r)] == [
        "Cem",
        "Zeynep",
        "ayse",
        "Berk",
    ]
