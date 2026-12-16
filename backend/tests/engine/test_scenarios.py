"""Engine quality scenarios S1, S2, S7 (engine test plan, section 4). Owner: Sara.

Each scenario has a known best answer. The teams are checked with Liwa's evaluate_team,
so the tests use the same REQ-46 rules as the screens. Time limit 10 s (test plan,
section 2). The other students get random profiles from make_students, so the engine has
to find the answer among realistic noise.

S1: 4 Python students at Intermediate+, 4 teams -> every team Python covered (REQ-44, 46a)
S2: 4 experienced students, 4 teams, experience required -> one per team (REQ-44, 46b)
S7: nobody has the required skill -> teams are still made, every team missing (REQ-47)
S8: the skill only below the minimum level -> spread out, so teams are weak, not missing
    (REQ-46a)
S9: requests turned off (no accepted pairs) -> still feasible, P1 and P2 hold (Generate Teams flow 7b)
S12: 30 % incomplete profiles -> all placed and counted for size, bring nothing, left out
    of the shared hours (REQ-45, D5)
F3: an empty class list -> can_split false; generate refuses it (REQ-43)
"""

from __future__ import annotations

from collections import Counter
from dataclasses import replace
from uuid import UUID

import pytest

from app.domain.types import ProjectSettings, RoleReq, SkillReq
from app.modules.evaluation.service import evaluate_team
from app.modules.generation.engine import can_split, generate, team_sizes

from .students import ROLES, SKILLS, make_students

LIMIT = 10  # seconds, quality scenarios (test plan, section 2)
PYTHON = UUID(int=999)  # not in SKILLS, so only the students given it below have it


def _evaluate(students, teams, settings):
    by_id = {s.entry_id: s for s in students}
    return [evaluate_team([by_id[e] for e in team], settings) for team in teams]


def test_s1_four_python_students_one_in_each_team():
    """S1 (REQ-44, REQ-46a): exactly 4 students know Python at Intermediate or above."""
    students = make_students(16, seed=11, incomplete_share=0)
    for i, level in zip((0, 5, 6, 13), (2, 3, 2, 3), strict=True):
        students[i] = replace(students[i], skills={**students[i].skills, PYTHON: level})
    settings = ProjectSettings(4, 4, skill_reqs=(SkillReq(PYTHON, 2, 1),))
    teams = generate(students, settings, [], time_limit_s=LIMIT)
    results = _evaluate(students, teams, settings)
    assert len(teams) == 4
    assert [r.skills[0].status for r in results] == ["covered"] * 4
    assert [r.skills[0].members_qualified for r in results] == [1, 1, 1, 1]


def test_s2_four_experienced_students_one_in_each_team():
    """S2 (REQ-44 spread, REQ-46b): experience required, exactly 4 experienced students."""
    students = make_students(16, seed=12, incomplete_share=0)
    students = [replace(s, has_experience=i in (1, 2, 3, 9)) for i, s in enumerate(students)]
    settings = ProjectSettings(4, 4, experience_required=True)
    teams = generate(students, settings, [], time_limit_s=LIMIT)
    results = _evaluate(students, teams, settings)
    assert [r.experience.status for r in results] == ["met"] * 4
    assert [r.experience.experienced_count for r in results] == [1, 1, 1, 1]


def test_s7_nobody_has_the_skill_teams_still_made():
    """S7 (REQ-47): a requirement nobody can meet is a preference, never an error."""
    students = make_students(22, seed=13)
    missing = UUID(int=998)  # nobody has it
    settings = ProjectSettings(
        4, 5, skill_reqs=(SkillReq(missing, 1, 1), SkillReq(SKILLS[0], 2, 1))
    )
    teams = generate(students, settings, [], time_limit_s=LIMIT)
    results = _evaluate(students, teams, settings)
    assert sorted(len(t) for t in teams) == [4, 4, 4, 5, 5]
    assert [r.skills[0].status for r in results] == ["missing"] * 5
    assert all(r.size_status == "ok" for r in results)


def test_s8_skill_below_the_level_is_spread_so_teams_are_weak():
    """S8 (REQ-46a): nobody reaches Intermediate in Python, but 4 students know it at
    Beginner. With 4 teams the engine spreads them: every team weak, none missing."""
    students = make_students(16, seed=14, incomplete_share=0)
    beginners = (2, 7, 8, 15)
    students = [
        replace(s, skills={**s.skills, PYTHON: 1} if i in beginners else s.skills)
        for i, s in enumerate(students)
    ]
    settings = ProjectSettings(4, 4, skill_reqs=(SkillReq(PYTHON, 2, 1),))
    teams = generate(students, settings, [], time_limit_s=LIMIT)
    results = _evaluate(students, teams, settings)
    assert [r.skills[0].status for r in results] == ["weak"] * 4
    assert [r.skills[0].members_with_skill for r in results] == [1, 1, 1, 1]


def test_s9_requests_off_no_accepted_pairs_still_feasible():
    """S9 (Generate Teams flow 7b): the same class with the pairs withdrawn still gets
    complete teams of the right sizes (P1, P2)."""
    students = make_students(23, seed=15)
    settings = ProjectSettings(
        4,
        5,
        skill_reqs=(SkillReq(SKILLS[0], 2, 1),),
        role_reqs=(RoleReq(ROLES[0], 1),),
        experience_required=True,
        min_shared_hours=2,
    )
    pairs = [(students[0].entry_id, students[1].entry_id)]
    for accepted in (pairs, []):
        teams = generate(students, settings, accepted, time_limit_s=LIMIT)
        placed = [e for team in teams for e in team]
        assert Counter(placed) == Counter(s.entry_id for s in students)
        assert sorted((len(t) for t in teams), reverse=True) == team_sizes(23, 4, 5)


def test_s12_thirty_percent_incomplete_are_placed_and_bring_nothing():
    """S12 (REQ-45, D5): incomplete profiles are placed and counted for size, bring no
    skills, roles or experience, and are left out of the shared hours."""
    students = make_students(30, seed=16, incomplete_share=0.3)
    incomplete = {s.entry_id for s in students if not s.complete}
    assert 5 <= len(incomplete) <= 15  # about 30 %
    settings = ProjectSettings(
        4,
        5,
        skill_reqs=(SkillReq(SKILLS[0], 1, 1),),
        role_reqs=(RoleReq(ROLES[0], 1),),
        experience_required=True,
        min_shared_hours=1,
    )
    teams = generate(students, settings, [], time_limit_s=LIMIT)
    by_id = {s.entry_id: s for s in students}
    assert Counter(e for t in teams for e in t) == Counter(s.entry_id for s in students)
    assert sorted((len(t) for t in teams), reverse=True) == team_sizes(30, 4, 5)
    results = _evaluate(students, teams, settings)
    assert sum(len(r.incomplete_entry_ids) for r in results) == len(incomplete)
    for team, result in zip(teams, results, strict=True):
        complete = [by_id[e] for e in team if by_id[e].complete]
        # They bring nothing: the counts equal those of the complete members alone.
        alone = evaluate_team(complete, settings) if complete else None
        if alone is not None:
            assert result.skills[0].members_with_skill == alone.skills[0].members_with_skill
            assert result.roles.items[0].members_with_role == alone.roles.items[0].members_with_role
            assert result.experience.experienced_count == alone.experience.experienced_count
            assert result.shared_hours.hours == alone.shared_hours.hours  # left out (D5)


def test_f3_empty_class_list():
    """F3 (REQ-43): no students -> can_split is false for every range, and generate
    refuses it (the service answers TEAM_SIZE_NOT_POSSIBLE before calling it)."""
    assert not any(can_split(0, lo, hi) for lo in range(1, 6) for hi in range(lo, 8))
    with pytest.raises(ValueError):
        generate([], ProjectSettings(2, 3), [])
