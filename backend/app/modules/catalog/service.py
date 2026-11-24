"""Business rules of the `catalog` module (REQ-9, REQ-34). Owner: Sara.

The shared skill and team-role lists. Names are matched ignoring upper/lower case and
extra spaces, the same way as the generated `name_key` column of migration 0001, so
"machine  LEARNING" is the existing entry "Machine Learning".
"""

from sqlalchemy.orm import Session

from app.db.models import Skill, TeamRole
from app.db.repositories import catalog as catalog_repo


def name_key(name: str) -> str:
    """The comparison key: outer spaces removed, inner runs of spaces made single, lower case.

    Mirrors the database expression lower(regexp_replace(btrim(name), '\\s+', ' ', 'g')).
    "Python", " python ", "PYTHON" -> "python"; "Machine   Learning" -> "machine learning".
    """
    return " ".join(name.split()).lower()


def list_skills(db: Session) -> list[Skill]:
    """All skills, sorted by name ignoring case (REQ-9)."""
    return catalog_repo.list_skills(db)


def list_team_roles(db: Session) -> list[TeamRole]:
    """All team roles, sorted by name ignoring case (REQ-9)."""
    return catalog_repo.list_roles(db)


def add_skill(db: Session, name: str) -> tuple[Skill, bool]:
    """REQ-34: (skill, created). An existing skill with the same name is returned, not copied."""
    return catalog_repo.find_or_create_skill(db, name)


def add_team_role(db: Session, name: str) -> tuple[TeamRole, bool]:
    """REQ-34: (role, created). An existing role with the same name is returned, not copied."""
    return catalog_repo.find_or_create_role(db, name)
