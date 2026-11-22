"""Seed the shared skill and role lists and the demo accounts.

Owner: Yosr (DBA). Safe to run any number of times: existing rows are left alone
(skills/roles match on name_key, users on email), so a second run adds nothing.

Usage (from backend/):
    python scripts/seed.py                  # lists + demo users
    python scripts/seed.py --no-demo-users  # lists only (use this on production)

Environment:
    DATABASE_URL        postgresql+psycopg://user:pass@host/db   (required)
    SEED_DEMO_PASSWORD  password of every demo account (default below, 8+ chars, D7)
    APP_ENV             if "production", demo users are refused

Lists: decision D8 as decided on 22 Nov (58 technical skills, no soft skills) and the
six roles of Part 1.
To add entries later, append to the lists and re-run; only new names are added.
"""

from __future__ import annotations

import argparse
import os
import sys

import bcrypt
from sqlalchemy import create_engine, text

# --- D8: shared lists -------------------------------------------------------
SKILLS = [  # D8 (22 Nov): 58 technical skills, no soft skills
    # languages
    "Python", "Java", "C", "C++", "C#", "JavaScript", "TypeScript", "Go",
    "Kotlin", "Swift", "PHP", "R", "Dart",
    # web
    "HTML & CSS", "React", "Angular", "Vue.js", "Node.js", "Express.js",
    "Django", "Flask", "FastAPI", "Spring Boot", "ASP.NET", "REST API Design",
    # mobile
    "Android Development", "iOS Development", "Flutter", "React Native",
    # data and AI
    "SQL", "PostgreSQL", "MongoDB", "Data Analysis", "Data Visualization",
    "Machine Learning", "Deep Learning", "Computer Vision",
    "Natural Language Processing",
    # tools and cloud
    "Git", "Linux", "Docker", "CI/CD", "Cloud Computing",
    # testing and design
    "Software Testing", "Test Automation", "UML & Software Design",
    "UI/UX Design", "Figma",
    # networks, security, hardware
    "Computer Networks", "Cybersecurity", "Embedded Systems",
    "Microcontrollers (Arduino, STM32)", "IoT", "Digital Design (VHDL, Verilog)",
    "Signal Processing", "MATLAB", "Robotics", "Game Development (Unity)",
]  # fmt: skip
TEAM_ROLES = [  # the six roles of Part 1, Table 3
    "Team Leader",
    "Database Administrator",
    "UI Designer",
    "Front-End Developer",
    "Back-End Developer",
    "Tester",
]

# --- demo accounts (one instructor, six students) ---------------------------
DEMO_INSTRUCTOR = ("demo.instructor@medipol.edu.tr", "Demo Instructor")
DEMO_STUDENTS = [(f"demo.student{i}@std.medipol.edu.tr", f"Demo Student {i}") for i in range(1, 7)]
DEFAULT_DEMO_PASSWORD = "demo-pass-2026"


def hash_password(password: str) -> str:
    # Same scheme as auth (SEC-6: bcrypt). Switch to app.core.security.hash_password once it exists.
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def seed_lists(conn) -> dict[str, int]:
    added = {}
    for table, names in (("skills", SKILLS), ("team_roles", TEAM_ROLES)):
        result = conn.execute(
            text(f"INSERT INTO {table} (name) VALUES (:name) ON CONFLICT (name_key) DO NOTHING"),
            [{"name": n} for n in names],
        )
        added[table] = result.rowcount
    return added


def seed_demo_users(conn, password: str) -> int:
    pw_hash = hash_password(password)
    rows = [{"email": DEMO_INSTRUCTOR[0], "name": DEMO_INSTRUCTOR[1], "role": "instructor"}]
    rows += [{"email": e, "name": n, "role": "student"} for e, n in DEMO_STUDENTS]
    result = conn.execute(
        text(
            "INSERT INTO users (email, password_hash, full_name, role, status) "
            "VALUES (:email, :hash, :name, :role, 'active') ON CONFLICT (email) DO NOTHING"
        ),
        [r | {"hash": pw_hash} for r in rows],
    )
    return result.rowcount


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--no-demo-users", action="store_true", help="seed only the shared lists")
    args = parser.parse_args(argv)

    url = os.environ.get("DATABASE_URL")
    if not url:
        print("Set DATABASE_URL first.", file=sys.stderr)
        return 2
    demo = not args.no_demo_users
    if demo and os.environ.get("APP_ENV", "").lower() == "production":
        print(
            "Refusing to create demo users with APP_ENV=production; use --no-demo-users.",
            file=sys.stderr,
        )
        return 2
    password = os.environ.get("SEED_DEMO_PASSWORD", DEFAULT_DEMO_PASSWORD)
    if demo and len(password) < 8:
        print("SEED_DEMO_PASSWORD must have at least 8 characters (D7).", file=sys.stderr)
        return 2

    engine = create_engine(url)
    with engine.begin() as conn:  # one transaction: all or nothing
        added = seed_lists(conn)
        users = seed_demo_users(conn, password) if demo else 0
    engine.dispose()

    print(
        f"skills added: {added['skills']}, team roles added: {added['team_roles']}, "
        f"demo users added: {users}" + ("" if demo else " (skipped)")
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
