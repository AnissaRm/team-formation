"""Synthetic students for the engine tests (engine test plan, section 2). Owner: Sara.

make_students() builds made-up StudentInput rows from a seed: no database and no real
student data. The same seed always gives the same students, so a failing case can be
run again exactly.
"""

from __future__ import annotations

import random
from uuid import UUID

from app.domain.types import GRID_FIRST_HOUR, GRID_LAST_HOUR, StudentInput, slot_of

SKILLS = tuple(UUID(int=100 + i) for i in range(8))  # a small catalog, so skills overlap
ROLES = tuple(UUID(int=200 + i) for i in range(4))
BLOCK_HOURS = 4  # availability comes in blocks of 4 hours (for example 18:00 to 22:00)
BLOCK_STARTS = tuple(range(GRID_FIRST_HOUR, GRID_LAST_HOUR - BLOCK_HOURS + 2))  # 8 .. 18
GRID_SIZE = 7 * (GRID_LAST_HOUR - GRID_FIRST_HOUR + 1)  # 98 slots (D3)


def _slots(rng: random.Random, density: float) -> frozenset[int]:
    """About `density` of the 98 weekly slots, in blocks inside the D3 grid."""
    wanted = round(density * GRID_SIZE)
    slots: set[int] = set()
    while len(slots) < wanted:
        day, start = rng.randrange(7), rng.choice(BLOCK_STARTS)
        slots.update(slot_of(day, hour) for hour in range(start, start + BLOCK_HOURS))
    return frozenset(slots)


def make_students(
    n: int,
    seed: int = 0,
    skill_freq: float = 0.3,
    exp_rate: float = 0.3,
    avail_density: float = 0.25,
    incomplete_share: float = 0.05,
) -> list[StudentInput]:
    """n students with the defaults of the test plan (section 2).

    skill_freq: chance per skill in SKILLS (level 1 to 3, drawn evenly).
    exp_rate: share with previous project experience.
    avail_density: share of the 98 weekly slots a student is free in.
    incomplete_share: share with complete=False (an empty profile, D5).
    """
    rng = random.Random(seed)
    students = []
    for i in range(n):
        entry = UUID(int=10_000 + i)
        if rng.random() < incomplete_share:
            students.append(StudentInput(entry_id=entry, complete=False))
            continue
        students.append(
            StudentInput(
                entry_id=entry,
                complete=True,
                skills={s: rng.randint(1, 3) for s in SKILLS if rng.random() < skill_freq},
                roles=frozenset(r for r in ROLES if rng.random() < 0.3),
                has_experience=rng.random() < exp_rate,
                slots=_slots(rng, avail_density),
            )
        )
    return students
