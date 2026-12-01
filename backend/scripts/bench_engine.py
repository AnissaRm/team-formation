"""Engine benchmark on synthetic students (PERF-2, gate G2). Owner: Anissa.

Run from the backend folder:
    python scripts/bench_engine.py                          # 100 students, seed 1, 8 workers
    python scripts/bench_engine.py --students 60 --workers 1
    python scripts/bench_engine.py --table                  # the full table for the group

--table runs the sizes of Sara's engine test plan (section 6): 20, 60 and 100 students x
seeds 1, 2, 3 with 8 workers, plus 100 students with 1 and 2 workers (the test server has
half a CPU), and prints one Markdown table. With the 50 s limit it can take a few minutes.

Settings for every run (test plan section 6): teams of 4 to 5; 3 required skills (1 or 2
members each, minimum Intermediate); 2 preferred roles; experience required; minimum 3
shared hours; all importance Normal; 10 % of students in accepted pairs.

No database and no real student data: every student is made up from the seed. The
criterion summary uses Liwa's evaluate_team, so it shows what the screens will show.
"""

from __future__ import annotations

import argparse
import random
import sys
import time
from pathlib import Path
from uuid import UUID

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # so `app` imports work

from app.domain.types import (  # noqa: E402
    GRID_FIRST_HOUR,
    GRID_LAST_HOUR,
    ProjectSettings,
    RoleReq,
    SkillReq,
    StudentInput,
)
from app.modules.generation.engine import generate  # noqa: E402

try:
    from app.modules.evaluation.service import evaluate_team  # noqa: E402
except ImportError:  # Liwa's evaluator (#18) not merged yet
    evaluate_team = None

N_SKILLS = 58  # the size of the seeded skill list (D8)
N_ROLES = 6  # the six seeded roles (D8)
INCOMPLETE_SHARE = 1 / 20  # test plan default 0.05
EXPERIENCE_SHARE = 0.3  # test plan default exp_rate
SLOTS_WANTED = 24  # about a quarter of the 98 weekly slots (test plan avail_density 0.25)

SKILL = [UUID(int=i + 1) for i in range(N_SKILLS)]
ROLE = [UUID(int=1000 + i) for i in range(N_ROLES)]

SETTINGS = ProjectSettings(
    min_size=4,
    max_size=5,
    skill_reqs=(
        SkillReq(SKILL[0], min_level=2, members_needed=1),
        SkillReq(SKILL[1], min_level=2, members_needed=1),
        SkillReq(SKILL[2], min_level=2, members_needed=2),
    ),
    role_reqs=(RoleReq(ROLE[0], members_needed=1), RoleReq(ROLE[2], members_needed=1)),
    experience_required=True,
    min_shared_hours=3,
)

# Availability comes in blocks people really use, so shared slots are realistic.
BLOCKS = [  # (days, first hour, last hour), weights below
    (range(0, 5), 18, 21),  # weekday evenings
    (range(0, 5), 14, 17),  # weekday afternoons
    (range(0, 5), 10, 13),  # weekday mornings
    (range(5, 7), 10, 13),  # weekend mornings
    (range(5, 7), 14, 17),  # weekend afternoons
]
BLOCK_WEIGHTS = [5, 3, 1, 2, 2]


def _slots(rng: random.Random) -> frozenset[int]:
    slots: set[int] = set()
    while len(slots) < SLOTS_WANTED:
        days, first, last = rng.choices(BLOCKS, BLOCK_WEIGHTS)[0]
        day = rng.choice(list(days))
        first, last = max(first, GRID_FIRST_HOUR), min(last, GRID_LAST_HOUR)
        slots.update(day * 24 + hour for hour in range(first, last + 1))
    return frozenset(slots)


def synthetic_class(n: int, rng: random.Random) -> list[StudentInput]:
    """n students: 1 in 20 with an incomplete profile, the others a full random profile.

    The three required skills are common (like Python or SQL in a real class): each
    complete student has each of them with a chance of 1 in 3, at a random level.
    """
    students = []
    for i in range(n):
        entry = UUID(int=10_000 + i)
        if rng.random() < INCOMPLETE_SHARE:
            students.append(StudentInput(entry_id=entry, complete=False))
            continue
        chosen = [s for s in SKILL[:3] if rng.random() < 1 / 3]
        chosen += rng.sample(SKILL[3:], rng.randint(2, 6))
        students.append(
            StudentInput(
                entry_id=entry,
                complete=True,
                skills={s: rng.choice((1, 2, 2, 3)) for s in chosen},
                roles=frozenset(rng.sample(ROLE, rng.randint(1, 2))),
                has_experience=rng.random() < EXPERIENCE_SHARE,
                slots=_slots(rng),
            )
        )
    return students


def synthetic_pairs(students: list[StudentInput], rng: random.Random) -> list[tuple[UUID, UUID]]:
    """10 % of the students in accepted pairs (each student in at most one pair)."""
    chosen = rng.sample([s.entry_id for s in students], 2 * max(1, len(students) // 20))
    return [(chosen[j], chosen[j + 1]) for j in range(0, len(chosen), 2)]


def run(n: int, seed: int, workers: int, time_limit: float) -> dict:
    rng = random.Random(seed)
    students = synthetic_class(n, rng)
    pairs = synthetic_pairs(students, rng)

    start = time.perf_counter()
    teams = generate(students, SETTINGS, pairs, time_limit_s=time_limit, seed=seed, workers=workers)
    elapsed = time.perf_counter() - start

    by_id = {s.entry_id: s for s in students}
    team_of = {e: t for t, team in enumerate(teams) for e in team}
    placed = [e for team in teams for e in team]
    result = {
        "students": n,
        "seed": seed,
        "workers": workers,
        "time": elapsed,
        "teams": len(teams),
        "sizes": sorted((len(t) for t in teams), reverse=True),
        "placed_once": sorted(placed) == sorted(by_id),
        "incomplete": sum(not s.complete for s in students),
        "pairs": f"{sum(team_of[a] == team_of[b] for a, b in pairs)}/{len(pairs)}",
    }
    if evaluate_team is not None:
        evals = [evaluate_team([by_id[e] for e in team], SETTINGS) for team in teams]
        skills = [r.status for ev in evals for r in ev.skills]
        result["skills"] = "/".join(str(skills.count(s)) for s in ("covered", "weak", "missing"))
        for name, status in (
            ("experience", lambda ev: ev.experience.status),
            ("roles", lambda ev: ev.roles.status),
            ("hours", lambda ev: ev.shared_hours.status),
        ):
            result[name] = f"{sum(status(ev) == 'met' for ev in evals)}/{len(evals)}"
        result["exp_spread"] = "-".join(
            str(v)
            for v in (
                min(e.experience.experienced_count for e in evals),
                max(e.experience.experienced_count for e in evals),
            )
        )
    return result


COLUMNS = [
    ("students", "Students"),
    ("seed", "Seed"),
    ("workers", "Workers"),
    ("time", "Time (s)"),
    ("teams", "Teams"),
    ("placed_once", "Each placed once"),
    ("skills", "Skills C/W/M"),
    ("experience", "Experience met"),
    ("exp_spread", "Experienced per team"),
    ("roles", "Roles met"),
    ("hours", "Hours met"),
    ("pairs", "Pairs together"),
    ("incomplete", "Incomplete"),
]


def cell(result: dict, key: str) -> str:
    value = result.get(key, "n/a")
    if key == "time":
        return f"{value:.1f}"
    if key == "placed_once":
        return "PASS" if value else "FAIL"
    return str(value)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--students", type=int, default=100)
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--time-limit", type=float, default=50)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--table", action="store_true", help="run the full test-plan table")
    args = parser.parse_args()

    if evaluate_team is None:
        print("note: evaluate_team not found (Liwa's #18): criterion columns show n/a\n")

    if args.table:
        plan = [(n, seed, 8) for n in (20, 60, 100) for seed in (1, 2, 3)]
        plan += [(100, seed, w) for w in (1, 2) for seed in (1, 2, 3)]
    else:
        plan = [(args.students, args.seed, args.workers)]

    results = []
    for n, seed, workers in plan:
        results.append(run(n, seed, workers, args.time_limit))
        r = results[-1]
        print(f"done: {n} students, seed {seed}, {workers} workers, {r['time']:.1f} s", flush=True)

    print()
    print(
        f"Engine v1, time limit {args.time_limit:g} s, teams of 4-5; time is the engine only "
        "(PERF-2: whole request <= 60 s = 50 s solver + 10 s loading and saving)"
    )
    print()
    print("| " + " | ".join(title for _, title in COLUMNS) + " |")
    print("|" + "---|" * len(COLUMNS))
    for r in results:
        print("| " + " | ".join(cell(r, key) for key, _ in COLUMNS) + " |")
    worst = max(r["time"] for r in results)
    ok = all(r["placed_once"] for r in results) and worst < 60
    print()
    print(
        f"slowest run: {worst:.1f} s -> {'PASS' if ok else 'FAIL'} (PERF-2 engine part, "
        "every student placed once)"
    )


if __name__ == "__main__":
    main()