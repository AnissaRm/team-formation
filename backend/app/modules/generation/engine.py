"""Team formation engine. Owner: Anissa. REQ-41 - 50, PERF-2, decisions D4, D5, D24.

Pure functions: no database, no HTTP, no clock. Same input and seed -> same output
(with workers=1; several workers are not exactly repeatable, D24).

Engine v1 (Sprint 2): team sizes, the four criteria of REQ-46 with the instructor's
importance (REQ-42), experience spread and accepted pairs (REQ-44), greedy fallback
(REQ-47, PERF-2). Sprint 4: `avoid` for alternatives (REQ-51, REQ-54, D24).

How it decides (Back-End tab, step 2). The only hard rules are "every student in exactly
one team" and the D4 team sizes; everything else is a preference, so the engine always
produces teams (REQ-47). For each team it rewards:
- each required skill Covered (and, less, Present, so Weak is preferred over Missing);
- experience Met, when the project requires it;
- preferred roles: all Met, and each role item Met;
- shared hours Met, when the project sets a minimum;
and it penalizes an uneven spread of experienced students (REQ-44, always on). Each
criterion is multiplied by its importance weight. Accepted pairs get the smallest reward
of all, so keeping a pair together never costs a criterion or the balance (REQ-44).

Incomplete profiles (D5): placed and counted for size, but no skills, roles or
experience, and left out of the shared-hours calculation. The same rules as Liwa's
evaluate_team, so the engine aims at exactly what the screens will show.
"""

from __future__ import annotations

import math
from collections.abc import Sequence

from ortools.sat.python import cp_model

from app.domain.types import (
    AcceptedPair,
    Assignment,
    ProjectSettings,
    RoleReq,
    SkillReq,
    StudentInput,
)

# --------------------------------------------------------------------------- weights
# Importance weights from the roadmap (Back-End tab, step 2), scaled to integers.
IMPORTANCE_WEIGHT = {"low": 1, "normal": 3, "high": 9}
# Points per team. Skill and role-item points are shared out over the number of
# requirements, so a project with many requirements does not drown the other criteria.
COVERED_POINTS = 10  # a required skill reaches "covered" in a team
PRESENT_POINTS = 4  # the skill is at least present ("weak" instead of "missing")
EXPERIENCE_POINTS = 10  # experience "met" in a team (only when required)
ROLES_MET_POINTS = 10  # every preferred role of the project "met" in a team
ROLE_ITEM_POINTS = 3  # one role item met (partial progress towards all roles)
HOURS_POINTS = 10  # shared hours "met" in a team (only when a minimum is set)
SPREAD_PENALTY = 5  # per experienced student of difference between teams
SCALE = 60  # multiplies every criterion above, so the divisions stay whole numbers
PAIR_POINTS = 1  # NOT scaled: always smaller than any criterion (REQ-44)
MAX_HOUR_SLOTS = 60  # model size control: at most this many candidate shared slots
DETERMINISTIC_SHARE = 0.2  # workers=1: share of the time limit given as solver work units
CHANGED_SHARE = 10  # an alternative changes the teammates of max(2, n/10) students (P8)
# Importance keys as stored on the project (contract section 4, camelCase).
SKILLS_KEY, EXPERIENCE_KEY, ROLES_KEY, HOURS_KEY = (
    "requiredSkills",
    "experience",
    "preferredRoles",
    "sharedHours",
)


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


class SolverError(Exception):
    """The solver failed (REQ-48). The caller keeps the existing draft (SOLVER_ERROR)."""


# --------------------------------------------------------------------------- alternatives


def min_changed_students(n_students: int) -> int:
    """How many students an alternative must give a different set of teammates (Sara's
    P8: at least max(2, n/10))."""
    return max(2, math.ceil(n_students / CHANGED_SHARE))


def _old_teammates(students: Sequence[StudentInput], earlier: Assignment) -> list[list[int]]:
    """For each student (input order), the indexes of their teammates in `earlier`.
    Students added since (not in `earlier`) have none; removed students are ignored."""
    index = {s.entry_id: i for i, s in enumerate(students)}
    mates: list[list[int]] = [[] for _ in students]
    for team in earlier:
        members = [index[e] for e in team if e in index]
        for i in members:
            mates[i] = [j for j in members if j != i]
    return mates


def changed_students(
    students: Sequence[StudentInput], team_of: Sequence[int], earlier: Assignment
) -> int:
    """Number of students whose set of teammates differs from `earlier` (P8). Team
    numbers do not matter: the same teams in another order change nobody."""
    old = [set(m) for m in _old_teammates(students, earlier)]
    return sum(
        {j for j in range(len(students)) if j != i and team_of[j] == team_of[i]} != old[i]
        for i in range(len(students))
    )


# --------------------------------------------------------------------------- D5 helpers
# One place for "what does a student bring": an incomplete profile brings nothing.


def _qualified(student: StudentInput, req: SkillReq) -> bool:
    """At or above the minimum level. Incomplete profiles count as empty (D5)."""
    return student.complete and student.skills.get(req.skill_id, 0) >= req.min_level


def _has_skill(student: StudentInput, req: SkillReq) -> bool:
    """Has the skill at any level. Incomplete profiles count as empty (D5)."""
    return student.complete and req.skill_id in student.skills


def _experienced(student: StudentInput) -> bool:
    """Answered "yes" to previous project experience. Incomplete -> no (D5)."""
    return student.complete and student.has_experience is True


def _prefers(student: StudentInput, req: RoleReq) -> bool:
    """Lists the role among their preferred roles. Incomplete -> no (D5)."""
    return student.complete and req.role_id in student.roles


def _counts_for_hours(student: StudentInput) -> bool:
    """Only complete profiles take part in the shared-hours calculation (D5)."""
    return student.complete


def _weight(settings: ProjectSettings, key: str) -> int:
    return IMPORTANCE_WEIGHT[settings.importance.get(key, "normal")]


# --------------------------------------------------------------------------- greedy


def greedy_assignment(students: Sequence[StudentInput], settings: ProjectSettings) -> list[int]:
    """A quick, deterministic assignment: team index per student (input order).

    Students holding the rarest required skills are dealt first, then experienced
    students, round-robin, so those skills and the experience spread across teams. Used as
    the solver's hint and as the fallback when the solver finds nothing in time (REQ-47:
    teams are always produced).
    """
    sizes = team_sizes(len(students), settings.min_size, settings.max_size)
    holders = [sum(_has_skill(s, r) for s in students) for r in settings.skill_reqs]

    def rarity(i: int) -> tuple[int, int, int]:
        counts = [
            holders[j] for j, r in enumerate(settings.skill_reqs) if _has_skill(students[i], r)
        ]
        rarest = min(counts) if counts else len(students) + 1
        return (rarest, 0 if _experienced(students[i]) else 1, i)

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


def _candidate_slots(students: Sequence[StudentInput], smallest: int) -> list[int]:
    """Slots worth modelling for shared hours (model size control, Back-End tab step 2).

    A slot can only be shared by a team if enough students are free then: the complete
    profiles free at that hour plus the incomplete ones (who are left out, D5). Keep the
    MAX_HOUR_SLOTS most popular, ties by slot number, so the model stays deterministic.
    """
    counted = [s for s in students if _counts_for_hours(s)]
    left_out = len(students) - len(counted)
    popularity: dict[int, int] = {}
    for s in counted:
        for slot in s.slots:
            popularity[slot] = popularity.get(slot, 0) + 1
    useful = [h for h, c in popularity.items() if c + left_out >= smallest]
    useful.sort(key=lambda h: (-popularity[h], h))
    return sorted(useful[:MAX_HOUR_SLOTS])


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
    avoid: earlier assignments (the draft, then the first alternative). Against each, at
    least min_changed_students(n) students get a different set of teammates (REQ-51,
    Sara's P8); each alternative also uses another solver seed.
    workers: CP-SAT search workers, 8 by default; 1 makes runs repeatable (D24).
    Raises NoAlternativeFound when no assignment different from `avoid` exists (D24).
    Raises ValueError when the class cannot be split (the service checks can_split first).
    Raises SolverError when the solver itself fails (REQ-48).
    """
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

    # Every criterion below is a preference (an indicator rewarded in the objective), never
    # a hard rule (REQ-47). An indicator may only be 1 when its condition really holds; the
    # solver turns it on wherever it can. A team that cannot reach a condition gets no
    # indicator for it.
    objective: list[cp_model.LinearExprT] = []

    # Required skills (REQ-46 a).
    skill_reqs = settings.skill_reqs
    if skill_reqs:
        w = _weight(settings, SKILLS_KEY)
        cov_points = max(1, round(w * COVERED_POINTS * SCALE / len(skill_reqs)))
        pres_points = max(1, round(w * PRESENT_POINTS * SCALE / len(skill_reqs)))
        for r, req in enumerate(skill_reqs):
            qualified = [i for i in everyone if _qualified(students[i], req)]
            present = [i for i in everyone if _has_skill(students[i], req)]
            for t in range(k):
                in_team = members(t, qualified)
                if len(in_team) >= req.members_needed:
                    cov = model.new_bool_var(f"cov_{t}_{r}")
                    model.add(sum(in_team) >= req.members_needed).only_enforce_if(cov)
                    objective.append(cov_points * cov)
                in_team = members(t, present)
                if in_team:
                    pres = model.new_bool_var(f"pres_{t}_{r}")
                    model.add(sum(in_team) >= 1).only_enforce_if(pres)
                    objective.append(pres_points * pres)

    # Experience (REQ-46 b) and its spread (REQ-44, always on).
    experienced = [i for i in everyone if _experienced(students[i])]
    if experienced:
        if settings.experience_required:
            points = _weight(settings, EXPERIENCE_KEY) * EXPERIENCE_POINTS * SCALE
            for t in range(k):
                in_team = members(t, experienced)
                if in_team:
                    exp = model.new_bool_var(f"exp_{t}")
                    model.add(sum(in_team) >= 1).only_enforce_if(exp)
                    objective.append(points * exp)
        if k > 1:
            emax = model.new_int_var(0, len(experienced), "exp_max")
            emin = model.new_int_var(0, len(experienced), "exp_min")
            for t in range(k):
                count = sum(members(t, experienced))
                model.add(count <= emax)
                model.add(count >= emin)
            objective.append(-SPREAD_PENALTY * SCALE * (emax - emin))

    # Preferred roles (REQ-46 c). One member may count for several roles.
    role_reqs = settings.role_reqs
    if role_reqs:
        w = _weight(settings, ROLES_KEY)
        item_points = max(1, round(w * ROLE_ITEM_POINTS * SCALE / len(role_reqs)))
        all_points = w * ROLES_MET_POINTS * SCALE
        for t in range(k):
            items = []
            for r, req in enumerate(role_reqs):
                in_team = members(t, [i for i in everyone if _prefers(students[i], req)])
                if len(in_team) >= req.members_needed:
                    role = model.new_bool_var(f"role_{t}_{r}")
                    model.add(sum(in_team) >= req.members_needed).only_enforce_if(role)
                    objective.append(item_points * role)
                    items.append(role)
            if len(items) == len(role_reqs):  # all roles reachable in this team
                met = model.new_bool_var(f"roles_met_{t}")
                for role in items:
                    model.add_implication(met, role)
                objective.append(all_points * met)

    # Shared hours (REQ-46 d). free[t][h] may be 1 only if no complete member of team t is
    # busy at slot h; incomplete members are left out (D5). With no complete member the
    # evaluator finds no shared hours, so hours[t] also needs one complete member.
    minimum = settings.min_shared_hours
    if minimum > 0:
        slots = _candidate_slots(students, smallest)
        counted = [i for i in everyone if _counts_for_hours(students[i])]
        if len(slots) >= minimum and counted:
            points = _weight(settings, HOURS_KEY) * HOURS_POINTS * SCALE
            for t in range(k):
                free_vars = []
                for h in slots:
                    busy = members(t, [i for i in counted if h not in students[i].slots])
                    free = model.new_bool_var(f"free_{t}_{h}")
                    if busy:
                        model.add_bool_and([b.Not() for b in busy]).only_enforce_if(free)
                    free_vars.append(free)
                in_team = members(t, counted)
                if not in_team:
                    continue
                hours = model.new_bool_var(f"hours_{t}")
                model.add(sum(free_vars) >= minimum).only_enforce_if(hours)
                model.add(sum(in_team) >= 1).only_enforce_if(hours)
                objective.append(points * hours)

    # Accepted pairs (REQ-44): kept together only when it costs no criterion.
    index = {s.entry_id: i for i, s in enumerate(students)}
    seen: set[tuple[int, int]] = set()
    for a_id, b_id in accepted_pairs:
        a, b = index.get(a_id), index.get(b_id)
        if a is None or b is None or a == b or (min(a, b), max(a, b)) in seen:
            continue
        seen.add((min(a, b), max(a, b)))
        together = model.new_bool_var(f"pair_{a}_{b}")
        for t in range(k):
            xa, xb = x[a][t], x[b][t]
            if xa is None and xb is None:
                continue
            if xa is None:
                model.add(xb == 0).only_enforce_if(together)
            elif xb is None:
                model.add(xa == 0).only_enforce_if(together)
            else:
                model.add(xa == xb).only_enforce_if(together)
        objective.append(PAIR_POINTS * together)

    # Alternatives (REQ-51, D24, Sara's P8): against each earlier assignment, at least
    # `need` students must lose a teammate they had there, which is enough for a different
    # set of teammates. Only who is with whom counts, never the team numbers.
    need = min_changed_students(n)
    for a, earlier in enumerate(avoid):
        mates = _old_teammates(students, earlier)
        apart: dict[tuple[int, int], cp_model.IntVar] = {}
        changed: list[cp_model.IntVar] = []
        for i in everyone:
            options = []
            for j in mates[i]:
                pair = (min(i, j), max(i, j))
                if pair not in apart:
                    sep = model.new_bool_var(f"apart_{a}_{pair[0]}_{pair[1]}")
                    for t in range(k):
                        xa, xb = x[pair[0]][t], x[pair[1]][t]
                        if xa is not None and xb is not None:
                            model.add(xa + xb <= 1).only_enforce_if(sep)
                    apart[pair] = sep
                options.append(apart[pair])
            if options:
                lost_one = model.new_bool_var(f"changed_{a}_{i}")
                model.add_bool_or(options).only_enforce_if(lost_one)
                changed.append(lost_one)
        if len(changed) < need:  # too few students with teammates to change
            raise NoAlternativeFound(f"fewer than {need} students can change teammates")
        model.add(sum(changed) >= need)

    model.maximize(sum(objective))

    for i in everyone:
        for t in range(k):
            if x[i][t] is not None:
                model.add_hint(x[i][t], hint[i] == t)

    solver = cp_model.CpSolver()
    solver.parameters.num_workers = workers
    solver.parameters.random_seed = seed + len(avoid)  # another seed per alternative
    if workers == 1:
        # Repeatable runs (D24, Sara's P7): stop on the solver's own work counter, which is
        # the same on every run, instead of the clock. One unit took 1.3 to 3.5 s on our
        # laptops, so a budget of a fifth of the limit ends the search before the clock limit,
        # which stays as the safety net (PERF-2). If the clock still ends it first (a very
        # slow or busy machine), the teams are complete but may differ between runs.
        solver.parameters.max_deterministic_time = time_limit_s * DETERMINISTIC_SHARE
        solver.parameters.max_time_in_seconds = time_limit_s
    else:
        solver.parameters.max_time_in_seconds = time_limit_s
    try:
        status = solver.solve(model)
    except Exception as error:  # the solver itself failed (REQ-48)
        raise SolverError(str(error)) from error

    if status == cp_model.INFEASIBLE and avoid:
        # No partition differs enough from the earlier ones (D24, REQ-54).
        raise NoAlternativeFound("no assignment different enough from the earlier ones")
    if status in (cp_model.MODEL_INVALID, cp_model.INFEASIBLE):
        # Cannot happen with a correct model (sizes come from team_sizes): a bug, not a
        # "no teams" answer. The run fails and the old draft is kept (REQ-48).
        raise SolverError(f"solver status {solver.status_name(status)}")
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        # Nothing found in time: the greedy assignment is still a valid result (PERF-2),
        # but for an alternative only if it differs enough (REQ-54: else the draft stays).
        if any(changed_students(students, hint, earlier) < need for earlier in avoid):
            raise NoAlternativeFound("no different assignment found within the time limit")
        return _to_assignment(students, hint, k)

    team_of = [
        next(t for t in range(k) if x[i][t] is not None and solver.boolean_value(x[i][t]))
        for i in everyone
    ]
    return _to_assignment(students, team_of, k)


__all__ = [
    "NoAlternativeFound",
    "SolverError",
    "can_split",
    "changed_students",
    "generate",
    "greedy_assignment",
    "min_changed_students",
    "suggest_ranges",
    "team_count",
    "team_sizes",
]
