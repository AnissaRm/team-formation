"""Team formation engine. Owner: Anissa. REQ-41 - 50, PERF-2, decision D4.

Pure functions: no database, no HTTP, no clock. Same input and seed -> same output.
"""

from __future__ import annotations

import math
from collections.abc import Sequence

from app.domain.types import AcceptedPair, Assignment, ProjectSettings, StudentInput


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
    Implemented in Sprint 2 (see the Back-End tab of the roadmap).
    """
    raise NotImplementedError("generate() is not implemented yet")


__all__ = [
    "NoAlternativeFound",
    "can_split",
    "generate",
    "suggest_ranges",
    "team_count",
    "team_sizes",
]