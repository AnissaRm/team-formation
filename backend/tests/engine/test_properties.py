"""Engine properties P1 to P6 (engine test plan, section 3). Owner: Sara, reviewer: Anissa.

Written from the SRS, not from the engine code. Each test names the property and the
requirement it checks. Property tests use time_limit_s=2 (test plan, section 2).

P1: every entry_id in exactly one team (REQ-44)
P2: team sizes within [min, max] and differ by at most one (REQ-43, REQ-44, D4)
P3: can_split false exactly for the impossible cases; n = 0 always false (REQ-43)
P4: suggest_ranges gives at most 3 ranges, each min >= 2 and possible (REQ-43, D4)
P5: incomplete profiles are placed, even when everyone is incomplete (REQ-45, D5)
P6: generate returns within time_limit_s + 5 s and never raises (REQ-47, PERF-2)
P8: an alternative gives max(2, n/10) students other teammates, or NoAlternativeFound
    (REQ-51 to 54, D24)
"""

from __future__ import annotations

import time
from collections import Counter

import pytest
from hypothesis import HealthCheck, assume, given, settings
from hypothesis import strategies as st

from app.domain.types import GRID_SLOTS, ProjectSettings, RoleReq, SkillReq
from app.modules.generation.engine import NoAlternativeFound, can_split, generate, suggest_ranges

from .students import ROLES, SKILLS, make_students

LIMIT = 2  # seconds, property tests in CI (test plan, section 2)
SLACK = 5  # P6: generate must return within LIMIT + SLACK


def _brute_force_can_split(n: int, lo: int, hi: int) -> bool:
    """Some number of teams k holds n students with every team between lo and hi."""
    return lo >= 1 and any(k * lo <= n <= k * hi for k in range(1, n + 1))


def _project(lo: int, hi: int, experience: bool, hours: int) -> ProjectSettings:
    """Every criterion switched on, so the engine does its full work."""
    return ProjectSettings(
        min_size=lo,
        max_size=hi,
        skill_reqs=(SkillReq(SKILLS[0], 2, 1), SkillReq(SKILLS[1], 1, 2)),
        role_reqs=(RoleReq(ROLES[0], 1),),
        experience_required=experience,
        min_shared_hours=hours,
    )


def _check_teams(students, teams, lo: int, hi: int) -> None:
    # P1: the teams hold every entry exactly once (compared as multisets).
    placed = [entry for team in teams for entry in team]
    assert Counter(placed) == Counter(s.entry_id for s in students)
    # P2: every size within the range, and sizes differ by at most one.
    sizes = [len(team) for team in teams]
    assert all(lo <= size <= hi for size in sizes), sizes
    assert max(sizes) - min(sizes) <= 1, sizes


# ------------------------------------------------------------------ P1, P2, P5, P6
@settings(max_examples=50, deadline=None, suppress_health_check=[HealthCheck.too_slow])
@given(
    n=st.integers(2, 40),
    lo=st.integers(2, 5),
    extra=st.integers(0, 3),
    seed=st.integers(0, 10_000),
    incomplete=st.sampled_from([0.0, 0.05, 0.3, 1.0]),
    experience=st.booleans(),
    hours=st.integers(0, 3),
)
def test_p1_p2_p5_p6_generate_on_random_classes(n, lo, extra, seed, incomplete, experience, hours):
    """P1, P2, P5, P6 on random classes with every criterion on (REQ-43 to 45, 47)."""
    hi = lo + extra
    assume(can_split(n, lo, hi))
    students = make_students(n, seed=seed, incomplete_share=incomplete)
    start = time.perf_counter()
    teams = generate(students, _project(lo, hi, experience, hours), [], time_limit_s=LIMIT)
    assert time.perf_counter() - start <= LIMIT + SLACK  # P6
    _check_teams(students, teams, lo, hi)  # P1, P2 (and P5 for the incomplete ones)


def test_p5_all_students_incomplete():
    """P5 (REQ-45, D5): a class where nobody finished their profile still gets teams."""
    students = make_students(23, seed=5, incomplete_share=1.0)
    assert not any(s.complete for s in students)
    teams = generate(students, _project(4, 5, True, 3), [], time_limit_s=LIMIT)
    _check_teams(students, teams, 4, 5)


def test_p6_hundred_students_within_the_limit():
    """P6 (PERF-2): the largest class size of PERF-2 returns within the limit + 5 s."""
    students = make_students(100, seed=1)
    start = time.perf_counter()
    teams = generate(students, _project(4, 5, True, 3), [], time_limit_s=LIMIT)
    assert time.perf_counter() - start <= LIMIT + SLACK
    _check_teams(students, teams, 4, 5)


# ------------------------------------------------------------------ P3, P4 (no solver)
@settings(max_examples=500)
@given(n=st.integers(0, 80), lo=st.integers(0, 10), hi=st.integers(0, 12))
def test_p3_can_split_matches_brute_force(n, lo, hi):
    """P3 (REQ-43): can_split is true exactly when some team count fits."""
    assert can_split(n, lo, hi) == _brute_force_can_split(n, lo, hi)


def test_p3_fixed_cases():
    """P3 (REQ-43): the plan's fixed case, and an empty class list is never splittable."""
    assert not can_split(7, 4, 5)
    assert all(not can_split(0, lo, hi) for lo in range(0, 6) for hi in range(lo, 8))


@settings(max_examples=500)
@given(n=st.integers(1, 80), lo=st.integers(2, 8), extra=st.integers(0, 4))
def test_p4_suggested_ranges_are_possible(n, lo, extra):
    """P4 (REQ-43, D4): at most 3 suggestions, each with min >= 2 and possible."""
    ranges = suggest_ranges(n, lo, lo + extra)
    assert len(ranges) <= 3
    assert len(set(ranges)) == len(ranges)
    for new_lo, new_hi in ranges:
        assert 2 <= new_lo <= new_hi
        assert can_split(n, new_lo, new_hi)


def test_p4_fixed_case():
    """P4 (D4): 7 students, teams of 4 to 5 -> the three ranges in the plan, closest first."""
    assert suggest_ranges(7, 4, 5) == [(3, 5), (4, 7), (3, 6)]


# ------------------------------------------------------------------ the generator itself
def test_make_students_stays_inside_the_d3_grid_and_is_repeatable():
    """Test plan section 2: slots are always 8 to 165 inside the grid; same seed, same data."""
    students = make_students(200, seed=7, avail_density=0.5)
    assert all(s.slots <= GRID_SLOTS for s in students)
    assert make_students(200, seed=7, avail_density=0.5) == students
    incomplete = [s for s in make_students(50, seed=1, incomplete_share=1.0)]
    assert all(not s.skills and not s.roles and not s.slots for s in incomplete)


# ------------------------------------------------------------------ P8 (alternatives)
def _teammates(assignment) -> dict:
    """Each student's set of teammates. Compared here independently of the engine."""
    return {e: frozenset(team) - {e} for team in assignment for e in team}


def _changed(new, old) -> int:
    a, b = _teammates(new), _teammates(old)
    return sum(a[e] != b.get(e) for e in a)


@settings(max_examples=25, deadline=None, suppress_health_check=[HealthCheck.too_slow])
@given(
    n=st.integers(4, 30),
    lo=st.integers(2, 4),
    extra=st.integers(0, 2),
    seed=st.integers(0, 10_000),
    incomplete=st.sampled_from([0.0, 0.3]),
)
def test_p8_alternative_differs_enough_or_none_exists(n, lo, extra, seed, incomplete):
    """P8 (REQ-51 to 54, D24): against the draft, an alternative gives at least
    max(2, n/10) students a different set of teammates, keeps P1 and P2, or the engine
    raises NoAlternativeFound. A second alternative differs from both the draft and the
    first one."""
    hi = lo + extra
    assume(can_split(n, lo, hi))
    students = make_students(n, seed=seed, incomplete_share=incomplete)
    project = _project(lo, hi, True, 1)
    need = max(2, -(-n // 10))  # max(2, n/10), rounded up
    draft = generate(students, project, [], time_limit_s=LIMIT, workers=1)
    try:
        first = generate(students, project, [], time_limit_s=LIMIT, workers=1, avoid=[draft])
    except NoAlternativeFound:
        return
    _check_teams(students, first, lo, hi)
    assert _changed(first, draft) >= need
    try:
        second = generate(
            students, project, [], time_limit_s=LIMIT, workers=1, avoid=[draft, first]
        )
    except NoAlternativeFound:
        return
    _check_teams(students, second, lo, hi)
    assert _changed(second, draft) >= need and _changed(second, first) >= need


def test_p8_only_one_partition_raises():
    """P8 fixed case: 4 students in teams of exactly 4 have no alternative (REQ-54)."""
    students = make_students(4, seed=3, incomplete_share=0)
    project = _project(4, 4, False, 0)
    draft = generate(students, project, [], time_limit_s=LIMIT)
    with pytest.raises(NoAlternativeFound):
        generate(students, project, [], time_limit_s=LIMIT, avoid=[draft])


def test_p8_two_teams_of_two_has_exactly_two_alternatives():
    """P8 fixed case: 4 students in teams of 2 can be paired 3 ways, so the draft has
    exactly two alternatives, and a third request finds none (D24)."""
    students = make_students(4, seed=4, incomplete_share=0)
    project = _project(2, 2, False, 0)
    draft = generate(students, project, [], time_limit_s=LIMIT, workers=1)
    first = generate(students, project, [], time_limit_s=LIMIT, workers=1, avoid=[draft])
    second = generate(students, project, [], time_limit_s=LIMIT, workers=1, avoid=[draft, first])
    pairings = {frozenset(frozenset(t) for t in a) for a in (draft, first, second)}
    assert len(pairings) == 3
    with pytest.raises(NoAlternativeFound):
        generate(students, project, [], time_limit_s=LIMIT, workers=1, avoid=[draft, first, second])
