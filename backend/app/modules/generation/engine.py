"""Team formation engine. Owner: Anissa. REQ-41 - 50, PERF-2, decision D4.

Pure functions: no database, no HTTP, no clock. Same input and seed -> same output.

Sprint 1 prototype: team sizes and required skills only (see the Back-End tab of the
roadmap). Experience, preferred roles, shared hours, accepted pairs and `avoid` come in
Sprint 2 and Sprint 4.
"""

from __future__ import annotations

import math
from collections.abc import Sequence

from ortools.sat.python import cp_model

from app.domain.types import (
    AcceptedPair,
    Assignment,
    ProjectSettings,
    SkillReq,
    StudentInput,
)

# Importance weights from the roadmap (Back-End tab, step 2), scaled to integers.
IMPORTANCE_WEIGHT = {"low": 1, "normal": 3, "high": 9}
COVERED_POINTS = 10  # a required skill reaches "covered" in a team
PRESENT_POINTS = 4  # the skill is at least present ("weak" instead of "missing")


def can_split(n_students: int, min_size: int, max_size: int) -> bool:
    """True when n students can be divided into teams of min_size..max_size (REQ-43)."""
    if n_students <= 0 or min_size < 1 or min_size > max_size:
        return False
    return math.ceil(n_students / max_size) <= n_students // min_size


def team_count(n_students: int, max_size: int) -> int:
    """Decision D4: as few teams as possible."""
    return math.ceil(n_students / max_size)


def team_sizes(n_students: int, min_size: int, max_size: int) -> list[int]:
    """Balanced sizes for the D4 team count: they differ by at most one, largest first.

    Example: 58 students, 4-5 -> ten teams of 5 and two teams of 4.
    """
    if not can_split(n_students, min_size, max_size):
        raise ValueError(f"{n_students} students cannot form teams of {min_size}-{max_size}")
    k = team_count(n_students, max_size)
    base, extra = divmod(n_students, k)
    return [base + 1] * extra + [base] * (k - extra)


def suggest_ranges(n_students: int, min_size: int, max_size: int) -> list[tuple[int, int]]:
    """Up to three nearby size ranges that work, closest first (decision D4).

    Tried in order: lower the minimum, raise the maximum, both by one. Minimum size >= 2.
    Example: 7 students, 4-5 -> [(3, 5), (4, 7), (3, 6)].
    """
    if n_students <= 0:
        return []
    suggestions: list[tuple[int, int]] = []
    for new_min in range(min_size - 1, 1, -1):
        if can_split(n_students, new_min, max_size):
            suggestions.append((new_min, max_size))
            break
    for new_max in range(max_size + 1, n_students + 1):
        if can_split(n_students, min_size, new_max):
            suggestions.append((min_size, new_max))
            break
    both = (min_size - 1, max_size + 1)
    if both[0] >= 2 and can_split(n_students, *both) and both not in suggestions:
        suggestions.append(both)
    return suggestions[:3]


class NoAlternativeFound(Exception):
    """No configuration different from the ones in `avoid` exists (decision D24)."""


# --------------------------------------------------------------------------- helpers


def _qualified(student: StudentInput, req: SkillReq) -> bool:
    """At or above the minimum level. Incomplete profiles count as empty (D5)."""
    return student.complete and student.skills.get(req.skill_id, 0) >= req.min_level


def _has_skill(student: StudentInput, req: SkillReq) -> bool:
    """Has the skill at any level. Incomplete profiles count as empty (D5)."""
    return student.complete and req.skill_id in student.skills


def greedy_assignment(students: Sequence[StudentInput], settings: ProjectSettings) -> list[int]:
    """A quick, deterministic assignment: team index per student (input order).

    Students holding the rarest required skills are dealt first, round-robin, so those
    skills spread across teams. Used as the solver's hint and as the fallback when the
    solver finds nothing in time (REQ-47: teams are always produced).
    """
    sizes = team_sizes(len(students), settings.min_size, settings.max_size)
    holders = [sum(_has_skill(s, r) for s in students) for r in settings.skill_reqs]

    def rarity(i: int) -> tuple[int, int]:
        counts = [
            holders[j] for j, r in enumerate(settings.skill_reqs) if _has_skill(students[i], r)
        ]
        return (min(counts) if counts else len(students) + 1, i)

    order = sorted(range(len(students)), key=rarity)
    team_of = [0] * len(students)
    filled = [0] * len(sizes)
    t = 0
    for i in order:
        while filled[t] >= sizes[t]:
            t = (t + 1) % len(sizes)
        team_of[i] = t
        filled[t] += 1
        t = (t + 1) % len(sizes)
    return _number_by_first_member(team_of)


def _number_by_first_member(team_of: list[int]) -> list[int]:
    """Renumber teams in order of their first member, the form the solver model uses."""
    new_number: dict[int, int] = {}
    for t in team_of:
        new_number.setdefault(t, len(new_number))
    return [new_number[t] for t in team_of]


def _to_assignment(students: Sequence[StudentInput], team_of: list[int], k: int) -> Assignment:
    teams: Assignment = [[] for _ in range(k)]
    for i, t in enumerate(team_of):
        teams[t].append(students[i].entry_id)
    return teams


# --------------------------------------------------------------------------- generate


def generate(
    students: Sequence[StudentInput],
    settings: ProjectSettings,
    accepted_pairs: Sequence[AcceptedPair],
    time_limit_s: float = 50,
    seed: int = 0,
    avoid: Sequence[Assignment] = (),
    workers: int = 8,
) -> Assignment:
    """Return the best assignment found within the time limit (REQ-44).

    Every entry_id appears in exactly one team; team sizes come from team_sizes().
    time_limit_s: solver limit, 50 s inside PERF-2's 60 s.
    avoid: earlier assignments; the result must differ from each (REQ-51).
    workers: CP-SAT search workers, 8 by default; 1 makes runs repeatable (D24).
    Raises NoAlternativeFound when no assignment different from `avoid` exists (D24).
    Raises ValueError when the class cannot be split (the service checks can_split first).

    Sprint 1 prototype: sizes and required skills only; accepted_pairs is not used yet.
    """
    if avoid:
        raise NotImplementedError("avoid (alternatives) comes in Sprint 4")

    n = len(students)
    sizes = team_sizes(n, settings.min_size, settings.max_size)
    k = len(sizes)
    smallest, largest = min(sizes), max(sizes)
    hint = greedy_assignment(students, settings)

    model = cp_model.CpModel()

    # x[i][t] = 1 when student i is in team t. Symmetry breaking: student i can only be in
    # teams 0..i (teams numbered in order of their first member), so student 0 is in team 0.
    x = [[model.new_bool_var(f"x_{i}_{t}") if t <= i else None for t in range(k)] for i in range(n)]

    def members(t: int, who: Sequence[int]) -> list[cp_model.IntVar]:
        return [x[i][t] for i in who if x[i][t] is not None]

    everyone = range(n)
    for i in everyone:
        model.add_exactly_one(v for v in x[i] if v is not None)
    for t in range(k):
        model.add(sum(members(t, everyone)) >= smallest)
        model.add(sum(members(t, everyone)) <= largest)

    # Required skills: covered / present indicators, rewarded in the objective. They are
    # preferences, never hard constraints (REQ-47).
    objective: list[cp_model.LinearExprT] = []
    weight = IMPORTANCE_WEIGHT[settings.importance.get("requiredSkills", "normal")]
    for r, req in enumerate(settings.skill_reqs):
        qualified = [i for i in everyone if _qualified(students[i], req)]
        present = [i for i in everyone if _has_skill(students[i], req)]
        for t in range(k):
            # A team that cannot reach the level or has nobody with the skill gets no
            # indicator: that bonus is simply impossible for it.
            in_team_qualified = members(t, qualified)
            if len(in_team_qualified) >= req.members_needed:
                cov = model.new_bool_var(f"cov_{t}_{r}")
                model.add(sum(in_team_qualified) >= req.members_needed).only_enforce_if(cov)
                objective.append(weight * COVERED_POINTS * cov)
            in_team_present = members(t, present)
            if in_team_present:
                pres = model.new_bool_var(f"pres_{t}_{r}")
                model.add(sum(in_team_present) >= 1).only_enforce_if(pres)
                objective.append(weight * PRESENT_POINTS * pres)
    model.maximize(sum(objective))

    for i in everyone:
        for t in range(k):
            if x[i][t] is not None:
                model.add_hint(x[i][t], hint[i] == t)

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = time_limit_s
    solver.parameters.num_workers = workers
    solver.parameters.random_seed = seed
    status = solver.solve(model)

    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        # Nothing found in time: the greedy assignment is still a valid result (PERF-2).
        return _to_assignment(students, hint, k)

    team_of = [
        next(t for t in range(k) if x[i][t] is not None and solver.boolean_value(x[i][t]))
        for i in everyone
    ]
    return _to_assignment(students, team_of, k)


__all__ = [
    "NoAlternativeFound",
    "can_split",
    "generate",
    "greedy_assignment",
    "suggest_ranges",
    "team_count",
    "team_sizes",
]