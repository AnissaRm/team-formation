"""Sprint 1 engine prototype: team sizes and required skills (REQ-43, REQ-44, D4, D5).

Owner: Anissa. Sara's full property tests come later; these check the basics.
"""

from collections import Counter
from uuid import UUID, uuid4

import pytest

from app.domain.types import ProjectSettings, SkillReq, StudentInput
from app.modules.generation.engine import generate, greedy_assignment, team_sizes

PYTHON = UUID(int=1)
SQL = UUID(int=2)


def student(skills: dict[UUID, int] | None = None, complete: bool = True) -> StudentInput:
    return StudentInput(entry_id=uuid4(), complete=complete, skills=skills or {})


def check_complete(students: list[StudentInput], teams: list[list[UUID]], lo: int, hi: int):
    placed = [entry for team in teams for entry in team]
    assert Counter(placed) == Counter(s.entry_id for s in students)  # each exactly once
    assert sorted((len(t) for t in teams), reverse=True) == team_sizes(len(students), lo, hi)


def test_every_student_placed_once_with_d4_sizes() -> None:
    students = [student() for _ in range(58)]
    teams = generate(students, ProjectSettings(min_size=4, max_size=5), [], time_limit_s=10)
    check_complete(students, teams, 4, 5)


def test_rare_skill_is_spread_across_teams() -> None:
    # 3 Python students and 3 teams: the best result puts one in each team.
    students = [student({PYTHON: 2}) for _ in range(3)] + [student() for _ in range(12)]
    settings = ProjectSettings(
        min_size=4, max_size=5, skill_reqs=(SkillReq(PYTHON, min_level=2, members_needed=1),)
    )
    teams = generate(students, settings, [], time_limit_s=10)
    check_complete(students, teams, 4, 5)
    python_ids = {s.entry_id for s in students[:3]}
    assert all(len(python_ids & set(team)) == 1 for team in teams)


def test_incomplete_profiles_are_still_placed() -> None:
    # REQ-45, D5: incomplete or missing profiles are placed and count for team size.
    students = [student({SQL: 3}, complete=False) for _ in range(3)] + [
        student({SQL: 3}) for _ in range(5)
    ]
    settings = ProjectSettings(
        min_size=4, max_size=4, skill_reqs=(SkillReq(SQL, min_level=1, members_needed=1),)
    )
    teams = generate(students, settings, [], time_limit_s=10)
    check_complete(students, teams, 4, 4)


def test_same_seed_one_worker_gives_same_teams() -> None:
    # D24: with one worker the result is repeatable.
    students = [student({PYTHON: 1 + i % 3}) if i % 4 == 0 else student() for i in range(40)]
    settings = ProjectSettings(
        min_size=4, max_size=5, skill_reqs=(SkillReq(PYTHON, min_level=2, members_needed=1),)
    )
    first = generate(students, settings, [], time_limit_s=10, seed=7, workers=1)
    second = generate(students, settings, [], time_limit_s=10, seed=7, workers=1)
    assert first == second


def test_greedy_fallback_is_complete() -> None:
    students = [student({PYTHON: 3}) if i % 5 == 0 else student() for i in range(23)]
    settings = ProjectSettings(
        min_size=4, max_size=5, skill_reqs=(SkillReq(PYTHON, min_level=1, members_needed=1),)
    )
    team_of = greedy_assignment(students, settings)
    sizes = Counter(team_of).values()
    assert sorted(sizes, reverse=True) == team_sizes(23, 4, 5)


def test_avoid_is_not_implemented_yet() -> None:
    students = [student() for _ in range(8)]
    settings = ProjectSettings(min_size=4, max_size=4)
    earlier = generate(students, settings, [], time_limit_s=5)
    with pytest.raises(NotImplementedError):
        generate(students, settings, [], avoid=[earlier])