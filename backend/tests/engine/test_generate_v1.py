"""Engine v1: the four criteria, importance, experience spread, accepted pairs, failures.

Owner: Anissa (engine author); Sara's property and scenario tests (engine test plan) come
in her own files. Each case is built by hand so the best answer is known; the scenario
ids refer to the engine test plan (docs/engine-test-plan.md).
REQ-42, REQ-44, REQ-45, REQ-46 a-d, REQ-47, REQ-48, PERF-2, D5, D24.
"""

from collections import Counter
from uuid import UUID

import pytest

from app.domain.types import ProjectSettings, RoleReq, SkillReq, StudentInput
from app.modules.generation import engine
from app.modules.generation.engine import SolverError, generate, team_sizes

PYTHON = UUID(int=1)
LEADER, DESIGNER = UUID(int=101), UUID(int=102)
EVENING = frozenset({18, 19, 20})  # Monday 18:00-21:00
WEEKEND = frozenset({5 * 24 + 10, 5 * 24 + 11, 5 * 24 + 12})  # Saturday 10:00-13:00


def student(n: int, complete: bool = True, **profile) -> StudentInput:
    return StudentInput(entry_id=UUID(int=10_000 + n), complete=complete, **profile)


def team_of(teams: list[list[UUID]]) -> dict[UUID, int]:
    return {entry: t for t, team in enumerate(teams) for entry in team}


def check_complete(students: list[StudentInput], teams: list[list[UUID]], lo: int, hi: int):
    placed = [entry for team in teams for entry in team]
    assert Counter(placed) == Counter(s.entry_id for s in students)  # each exactly once
    assert sorted((len(t) for t in teams), reverse=True) == team_sizes(len(students), lo, hi)


def test_s2_one_experienced_member_in_every_team() -> None:
    # REQ-46 b, REQ-44 spread: 4 experienced students, 4 teams, experience required.
    students = [student(i, has_experience=i % 4 == 0) for i in range(16)]
    settings = ProjectSettings(min_size=4, max_size=4, experience_required=True)
    teams = generate(students, settings, [], time_limit_s=10)
    check_complete(students, teams, 4, 4)
    experienced = {s.entry_id for s in students if s.has_experience}
    assert [len(experienced & set(team)) for team in teams] == [1, 1, 1, 1]


def test_s3_experience_spread_even_when_not_required() -> None:
    # REQ-44: experienced students are spread across teams even with the requirement off.
    students = [student(i, has_experience=i < 6) for i in range(16)]
    teams = generate(students, ProjectSettings(min_size=4, max_size=4), [], time_limit_s=10)
    experienced = {s.entry_id for s in students if s.has_experience}
    counts = [len(experienced & set(team)) for team in teams]
    assert max(counts) - min(counts) <= 1


def test_s10_one_member_counts_for_two_roles() -> None:
    # REQ-46 c: the two students who prefer both roles end up in different teams.
    students = [
        student(i, roles=frozenset({LEADER, DESIGNER}) if i in (0, 1) else frozenset())
        for i in range(8)
    ]
    settings = ProjectSettings(
        min_size=4, max_size=4, role_reqs=(RoleReq(LEADER, 1), RoleReq(DESIGNER, 1))
    )
    teams = team_of(generate(students, settings, [], time_limit_s=10))
    assert teams[students[0].entry_id] != teams[students[1].entry_id]


def test_s11_students_free_at_the_same_hours_are_put_together() -> None:
    # REQ-46 d: two groups free at different hours, interleaved in the input.
    students = [student(i, slots=EVENING if i % 2 == 0 else WEEKEND) for i in range(8)]
    settings = ProjectSettings(min_size=4, max_size=4, min_shared_hours=3)
    teams = team_of(generate(students, settings, [], time_limit_s=10))
    evening = {teams[s.entry_id] for s in students if s.slots == EVENING}
    weekend = {teams[s.entry_id] for s in students if s.slots == WEEKEND}
    assert len(evening) == 1 and len(weekend) == 1 and evening != weekend


def test_d5_incomplete_profile_does_not_block_shared_hours() -> None:
    # D5: an incomplete member is left out of shared hours, so 3 evening students + 1
    # incomplete student still make a team with hours met; the weekend group stays together.
    students = [student(i, slots=EVENING) for i in range(3)]
    students += [student(i, slots=WEEKEND) for i in range(3, 7)]
    students += [student(7, complete=False)]
    settings = ProjectSettings(min_size=4, max_size=4, min_shared_hours=3)
    teams = team_of(generate(students, settings, [], time_limit_s=10))
    assert len({teams[s.entry_id] for s in students[:3]}) == 1
    assert len({teams[s.entry_id] for s in students[3:7]}) == 1


def test_s5_accepted_pair_kept_when_it_costs_nothing() -> None:
    # REQ-44: no requirements, so keeping the pair together costs nothing.
    students = [student(i) for i in range(8)]
    pair = (students[3].entry_id, students[6].entry_id)
    teams = team_of(generate(students, ProjectSettings(min_size=4, max_size=4), [pair]))
    assert teams[pair[0]] == teams[pair[1]]


def test_s6_accepted_pair_split_when_it_would_leave_a_skill_missing() -> None:
    # REQ-44: requests never override required skills. The only two Python students are a
    # pair; keeping them together would leave the other team without Python.
    students = [student(i, skills={PYTHON: 2} if i in (0, 1) else {}) for i in range(8)]
    settings = ProjectSettings(
        min_size=4, max_size=4, skill_reqs=(SkillReq(PYTHON, min_level=2, members_needed=1),)
    )
    pair = (students[0].entry_id, students[1].entry_id)
    teams = team_of(generate(students, settings, [pair], time_limit_s=10))
    assert teams[pair[0]] != teams[pair[1]]


@pytest.mark.parametrize("skills_importance, hours_importance", [("high", "low"), ("low", "high")])
def test_s4_importance_decides_between_skills_and_hours(skills_importance, hours_importance):
    # REQ-42: both criteria cannot be met together. The two Python students share their
    # free hours with two others; the other four share different hours.
    students = [
        student(i, skills={PYTHON: 2} if i < 2 else {}, slots=EVENING if i < 4 else WEEKEND)
        for i in range(8)
    ]
    settings = ProjectSettings(
        min_size=4,
        max_size=4,
        skill_reqs=(SkillReq(PYTHON, min_level=2, members_needed=1),),
        min_shared_hours=3,
        importance={
            "requiredSkills": skills_importance,
            "experience": "normal",
            "preferredRoles": "normal",
            "sharedHours": hours_importance,
        },
    )
    teams = team_of(generate(students, settings, [], time_limit_s=10))
    python_split = teams[students[0].entry_id] != teams[students[1].entry_id]
    assert python_split == (skills_importance == "high")


def test_p7_one_worker_repeatable_even_when_the_time_limit_ends_the_search() -> None:
    # D24 and Sara's #21 note: with workers=1 the search stops on the solver's work counter,
    # so two runs give the same teams even when they do not prove the best answer.
    students = [
        student(
            i,
            skills={PYTHON: 1 + i % 3} if i % 3 == 0 else {},
            roles=frozenset({LEADER}) if i % 5 == 0 else frozenset(),
            has_experience=i % 4 == 0,
            slots=EVENING if i % 2 else WEEKEND | {i % 7 * 24 + 9},
        )
        for i in range(60)
    ]
    settings = ProjectSettings(
        min_size=4,
        max_size=5,
        skill_reqs=(SkillReq(PYTHON, min_level=2, members_needed=1),),
        role_reqs=(RoleReq(LEADER, 1),),
        experience_required=True,
        min_shared_hours=2,
    )
    # 10 s limit -> 2 work units, about 3 s each run (7 s on a slow, busy laptop).
    first = generate(students, settings, [], time_limit_s=10, seed=3, workers=1)
    second = generate(students, settings, [], time_limit_s=10, seed=3, workers=1)
    assert first == second


def test_p9_very_short_limit_still_gives_complete_teams() -> None:
    # REQ-47, PERF-2: if the solver finds nothing in time, the greedy teams are returned.
    students = [student(i, has_experience=i % 3 == 0, slots=EVENING) for i in range(60)]
    settings = ProjectSettings(min_size=4, max_size=5, min_shared_hours=3)
    teams = generate(students, settings, [], time_limit_s=0.01)
    check_complete(students, teams, 4, 5)


def test_f1_solver_failure_raises_solver_error(monkeypatch) -> None:
    # REQ-48: a solver failure is reported, never turned into teams.
    def broken_solve(self, model, *args, **kwargs):
        raise RuntimeError("solver crashed")

    monkeypatch.setattr(engine.cp_model.CpSolver, "solve", broken_solve)
    with pytest.raises(SolverError):
        generate([student(i) for i in range(8)], ProjectSettings(min_size=4, max_size=4), [])


def test_pairs_with_unknown_or_repeated_entries_are_ignored() -> None:
    # Defensive: the loader only sends pairs from this class list, but a stray id must not
    # break generation.
    students = [student(i) for i in range(8)]
    a, b = students[0].entry_id, students[1].entry_id
    pairs = [(a, b), (b, a), (a, a), (a, UUID(int=999))]
    teams = generate(students, ProjectSettings(min_size=4, max_size=4), pairs)
    check_complete(students, teams, 4, 4)
    assert team_of(teams)[a] == team_of(teams)[b]