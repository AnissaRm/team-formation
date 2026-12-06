"""Engine quality scenarios S1, S2, S7 (engine test plan, section 4). Owner: Sara.

Each scenario has a known best answer. The teams are checked with Liwa's evaluate_team,
so the tests use the same REQ-46 rules as the screens. Time limit 10 s (test plan,
section 2). The other students get random profiles from make_students, so the engine has
to find the answer among realistic noise.

S1: 4 Python students at Intermediate+, 4 teams -> every team Python covered (REQ-44, 46a)
S2: 4 experienced students, 4 teams, experience required -> one per team (REQ-44, 46b)
S7: nobody has the required skill -> teams are still made, every team missing (REQ-47)
"""

from __future__ import annotations

from dataclasses import replace
from uuid import UUID

from app.domain.types import ProjectSettings, SkillReq
from app.modules.evaluation.service import evaluate_team
from app.modules.generation.engine import generate

from .students import SKILLS, make_students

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
