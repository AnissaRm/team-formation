"""Engine benchmark on synthetic students (PERF-2, gate G1). Owner: Anissa.

Run from the backend folder:
    python scripts/bench_engine.py                      # 100 students, 8 workers
    python scripts/bench_engine.py --students 60 --workers 1

No database and no real student data: every student is made up from the seed.
"""

from __future__ import annotations

import argparse
import random
import sys
import time
from pathlib import Path
from uuid import UUID

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # so `app` imports work

from app.domain.types import ProjectSettings, SkillReq, StudentInput  # noqa: E402
from app.modules.generation.engine import generate  # noqa: E402

N_SKILLS = 58  # the size of the seeded skill list (D8)


def synthetic_class(n: int, rng: random.Random) -> list[StudentInput]:
    """n students: about 1 in 12 with an incomplete profile, the others 2-6 random skills.

    Skills 1-4 (the ones the benchmark requires) are common, like Python or SQL in a real
    class: each complete student has each of them with a chance of 1 in 3.
    """
    students = []
    for i in range(n):
        complete = rng.random() > 1 / 12
        skills = {}
        if complete:
            common = [skill for skill in range(4) if rng.random() < 1 / 3]
            for skill in common + rng.sample(range(4, N_SKILLS), rng.randint(2, 6)):
                skills[UUID(int=skill + 1)] = rng.choice((1, 1, 2, 2, 3))
        students.append(
            StudentInput(entry_id=UUID(int=10_000 + i), complete=complete, skills=skills)
        )
    return students


def skill_status(team: list[StudentInput], req: SkillReq) -> str:
    """REQ-46 a, the same rule as Liwa's evaluator."""
    qualified = sum(s.complete and s.skills.get(req.skill_id, 0) >= req.min_level for s in team)
    present = sum(s.complete and req.skill_id in s.skills for s in team)
    if qualified >= req.members_needed:
        return "covered"
    return "weak" if present else "missing"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--students", type=int, default=100)
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--time-limit", type=float, default=50)
    parser.add_argument("--seed", type=int, default=0)
    args = parser.parse_args()

    rng = random.Random(args.seed)
    students = synthetic_class(args.students, rng)
    settings = ProjectSettings(
        min_size=4,
        max_size=5,
        skill_reqs=(
            SkillReq(UUID(int=1), min_level=2, members_needed=1),
            SkillReq(UUID(int=2), min_level=2, members_needed=1),
            SkillReq(UUID(int=3), min_level=1, members_needed=2),
            SkillReq(UUID(int=4), min_level=3, members_needed=1),
        ),
    )

    start = time.perf_counter()
    teams = generate(
        students,
        settings,
        [],
        time_limit_s=args.time_limit,
        seed=args.seed,
        workers=args.workers,
    )
    elapsed = time.perf_counter() - start

    by_id = {s.entry_id: s for s in students}
    placed = [entry for team in teams for entry in team]
    every_student_once = sorted(placed) == sorted(by_id)
    print(f"students: {len(students)}  workers: {args.workers}  time limit: {args.time_limit} s")
    print(f"time: {elapsed:.1f} s  ({'PASS' if elapsed < 60 else 'FAIL'}: PERF-2 under 60 s)")
    print(f"teams: {len(teams)}  sizes: {sorted((len(t) for t in teams), reverse=True)}")
    print(f"every student in exactly one team: {'PASS' if every_student_once else 'FAIL'}")
    print(f"profiles incomplete: {sum(not s.complete for s in students)}")
    for req in settings.skill_reqs:
        counts = {"covered": 0, "weak": 0, "missing": 0}
        for team in teams:
            counts[skill_status([by_id[e] for e in team], req)] += 1
        holders = sum(s.complete and req.skill_id in s.skills for s in students)
        print(
            f"skill {req.skill_id.int} (min level {req.min_level}, {req.members_needed} needed, "
            f"{holders} students have it): {counts}"
        )


if __name__ == "__main__":
    main()