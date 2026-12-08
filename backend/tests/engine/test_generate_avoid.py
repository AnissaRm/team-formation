"""Engine: `avoid` for alternatives (REQ-51, REQ-54, D24; Sara's engine test plan P8).

An alternative must give at least max(2, n/10) students a different set of teammates
than each earlier assignment, or the engine raises NoAlternativeFound. Teammate sets are
compared here independently of the engine's own helper.
"""

from __future__ import annotations

import math
from uuid import UUID

import pytest

from app.domain.types import ProjectSettings, SkillReq, StudentInput
from app.modules.generation.engine import (
    NoAlternativeFound,
    generate,
    min_changed_students,
)

PYTHON = UUID(int=1000)
SQL = UUID(int=1001)


def _students(n: int) -> list[StudentInput]:
    return [
        StudentInput(
            UUID(int=i + 1),
            complete=True,
            skills={PYTHON: 1 + i % 3, SQL: 1 + (i * 2) % 3},
            roles=frozenset(),
            has_experience=i % 4 == 0,
            slots=frozenset({14 + i % 3, 38}),
        )
        for i in range(n)
    ]


def _settings(min_size: int, max_size: int) -> ProjectSettings:
    return ProjectSettings(
        min_size,
        max_size,
        skill_reqs=(SkillReq(PYTHON, 2, 1), SkillReq(SQL, 3, 1)),
        experience_required=True,
        min_shared_hours=1,
    )


def _teammates(assignment: list[list[UUID]]) -> dict[UUID, frozenset[UUID]]:
    return {e: frozenset(t) - {e} for t in assignment for e in t}


def _changed(new: list[list[UUID]], old: list[list[UUID]]) -> int:
    a, b = _teammates(new), _teammates(old)
    return sum(a[e] != b.get(e) for e in a)


def _complete(assignment: list[list[UUID]], students: list[StudentInput]) -> None:
    placed = [e for t in assignment for e in t]
    assert sorted(placed) == sorted(s.entry_id for s in students)  # P1: everyone once


def _run(students, settings, **kw):
    return generate(students, settings, [], time_limit_s=5, workers=1, **kw)


def test_min_changed_students_is_max_of_two_and_a_tenth() -> None:
    assert [min_changed_students(n) for n in (4, 20, 21, 30, 100)] == [2, 2, 3, 3, 10]


def test_alternative_changes_enough_students() -> None:
    """P8: 30 students, 4-5 -> at least 3 students with other teammates."""
    students, settings = _students(30), _settings(4, 5)
    draft = _run(students, settings)
    alternative = _run(students, settings, avoid=[draft])
    _complete(alternative, students)
    assert sorted(map(len, alternative)) == sorted(map(len, draft))  # same D4 sizes
    assert _changed(alternative, draft) >= max(2, math.ceil(30 / 10))


def test_second_alternative_differs_from_draft_and_first() -> None:
    """REQ-51: two alternatives, each different from the draft and from each other."""
    students, settings = _students(20), _settings(3, 4)
    draft = _run(students, settings)
    first = _run(students, settings, avoid=[draft])
    second = _run(students, settings, avoid=[draft, first])
    _complete(second, students)
    assert _changed(first, draft) >= 2
    assert _changed(second, draft) >= 2 and _changed(second, first) >= 2


def test_same_teams_in_another_order_is_not_an_alternative() -> None:
    """Only who is with whom counts: renumbering the teams changes nobody."""
    students, settings = _students(12), _settings(3, 3)
    draft = _run(students, settings)
    alternative = _run(students, settings, avoid=[list(reversed(draft))])
    assert _changed(alternative, draft) >= 2


def test_only_one_possible_partition_raises() -> None:
    """P8 fixed case: 4 students in teams of exactly 4 -> NoAlternativeFound (REQ-54)."""
    students, settings = _students(4), _settings(4, 4)
    draft = _run(students, settings)
    with pytest.raises(NoAlternativeFound):
        _run(students, settings, avoid=[draft])


def test_students_added_since_the_draft_are_placed() -> None:
    """A student added after the draft (not in it) is placed like everyone else."""
    students, settings = _students(13), _settings(3, 4)
    draft = _run(students[:12], settings)
    alternative = _run(students, settings, avoid=[draft])
    _complete(alternative, students)


def test_repeatable_with_one_worker() -> None:
    """P7 still holds with avoid: same input and seed, same alternative."""
    students, settings = _students(16), _settings(4, 4)
    draft = _run(students, settings)
    assert _run(students, settings, avoid=[draft]) == _run(students, settings, avoid=[draft])


def test_very_short_limit_never_returns_the_same_teams() -> None:
    """P9 with avoid: either a complete, different assignment or NoAlternativeFound."""
    students, settings = _students(24), _settings(4, 4)
    draft = _run(students, settings)
    try:
        alternative = generate(students, settings, [], time_limit_s=0.01, avoid=[draft])
    except NoAlternativeFound:
        return
    _complete(alternative, students)
    assert _changed(alternative, draft) >= 3
