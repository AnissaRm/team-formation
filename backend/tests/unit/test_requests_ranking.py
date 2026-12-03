"""Recommendation ranking (REQ-16), without the database. Owner: Sara.

"Ranked by how well they complement the Student and fit the project requirements ...
Experience may be used for ranking but shall never be shown."
"""

from uuid import UUID

from app.modules.requests.service import Person, Requirements, rank, rank_score

PY, SQL, JS = UUID(int=1), UUID(int=2), UUID(int=3)
LEAD = UUID(int=10)
EVENING = frozenset({18, 19, 20})


def person(n, skills=None, roles=(), slots=EVENING, experience=False, name=None):
    return Person(
        student_id=UUID(int=100 + n),
        full_name=name or f"Student {n}",
        complete=True,
        skills=skills or {},
        roles=frozenset(roles),
        slots=frozenset(slots),
        has_experience=experience,
    )


REQ = Requirements(
    skills=[(PY, "intermediate")], roles=[LEAD], experience_required=True, min_shared_hours=2
)


def test_filling_my_gap_ranks_above_repeating_my_strength():
    """Complement: a classmate who brings the Python I lack beats one who repeats mine."""
    me = person(0, {SQL: "advanced"})
    brings_python = person(1, {PY: "advanced"})
    repeats_sql = person(2, {SQL: "advanced"})
    assert [p.student_id for p in rank(me, [repeats_sql, brings_python], REQ)] == [
        brings_python.student_id,
        repeats_sql.student_id,
    ]
    me_with_python = person(3, {PY: "advanced"})
    assert rank_score(me_with_python, brings_python, REQ) < rank_score(me, brings_python, REQ)


def test_below_the_level_ranks_above_not_having_the_skill():
    """Project fit: Python below the minimum is still closer than no Python (REQ-46a)."""
    me = person(0)
    beginner, none = person(1, {PY: "beginner"}), person(2)
    assert rank(me, [none, beginner], REQ)[0] == beginner


def test_preferred_role_and_shared_hours_count():
    me = person(0)
    leader = person(1, roles=[LEAD], slots={8})
    free_together = person(2, slots=EVENING)
    nothing = person(3, slots={9})
    ranked = rank(me, [nothing, free_together, leader], REQ)
    assert ranked[-1] == nothing
    assert rank_score(me, leader, REQ) > rank_score(me, nothing, REQ)
    assert rank_score(me, free_together, REQ) > rank_score(me, nothing, REQ)


def test_experience_only_when_required_and_i_have_none():
    """Experience may be used for ranking (REQ-16), here only to complement a student
    without it on a project that requires it."""
    me = person(0)
    experienced, other = person(1, experience=True), person(2)
    assert rank_score(me, experienced, REQ) > rank_score(me, other, REQ)
    not_required = Requirements(REQ.skills, REQ.roles, False, REQ.min_shared_hours)
    assert rank_score(me, experienced, not_required) == rank_score(me, other, not_required)
    experienced_me = person(3, experience=True)
    assert rank_score(experienced_me, experienced, REQ) == rank_score(experienced_me, other, REQ)


def test_ties_are_stable_more_shared_hours_then_name():
    me = person(0, slots=EVENING)
    b = person(1, name="Berk", slots={18})
    a = person(2, name="Ayse", slots={18})
    c = person(3, name="Cem", slots=EVENING)
    none = Requirements([], [], False, 0)
    # all score the same hours bonus (min 1 hour); Cem shares more hours, then by name
    assert [p.full_name for p in rank(me, [b, c, a], none)] == ["Cem", "Ayse", "Berk"]
