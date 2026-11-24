"""Unit tests of the shared skill and role lists. Owner: Sara."""

import pytest
from pydantic import ValidationError

from app.modules.catalog.schemas import NameRequest
from app.modules.catalog.service import name_key


@pytest.mark.parametrize("typed", ["Python", "python", "PYTHON", "  Python  ", "pYtHoN"])
def test_same_name_ignoring_case_gives_same_key(typed):
    """REQ-34: an entry with the same name, ignoring upper and lower case, is the same entry."""
    assert name_key(typed) == "python"


def test_inner_spaces_are_ignored_like_the_database():
    """Same rule as name_key in migration 0001: runs of spaces count as one space."""
    assert name_key("  Machine   LEARNING ") == "machine learning"


def test_different_names_give_different_keys():
    """REQ-34: only case and extra spaces are ignored."""
    assert name_key("Java") != name_key("JavaScript")


def test_seed_names_have_unique_keys():
    """D8: the 25 skills and 6 roles of the seed must not collide on name_key."""
    skills = [
        "Python",
        "Java",
        "C",
        "C++",
        "JavaScript",
        "HTML & CSS",
        "React",
        "Node.js",
        "Django",
        "SQL",
        "Data Analysis",
        "Machine Learning",
        "Mobile Development",
        "Software Testing",
        "Git",
        "Docker",
        "UI/UX Design",
        "Figma",
        "Computer Networks",
        "Cybersecurity",
        "Embedded Systems",
        "MATLAB",
        "Technical Writing",
        "Presentation Skills",
        "Project Management",
    ]
    roles = [
        "Team Leader",
        "Database Administrator",
        "UI Designer",
        "Front-End Developer",
        "Back-End Developer",
        "Tester",
    ]
    assert len({name_key(n) for n in skills}) == len(skills)
    assert len({name_key(n) for n in roles}) == len(roles)


def test_name_request_trims_outer_spaces():
    """REQ-34: the stored name has no outer spaces."""
    assert NameRequest(name="  Rust ").name == "Rust"


@pytest.mark.parametrize("bad", ["", "   ", "x" * 81])
def test_name_request_rejects_empty_or_too_long(bad):
    """openapi NameRequest: 1 to 80 characters."""
    with pytest.raises(ValidationError):
        NameRequest(name=bad)
