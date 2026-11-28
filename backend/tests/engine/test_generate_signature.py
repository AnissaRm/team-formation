"""The agreed generate() signature (Shared contracts section 6, decision D24). Owner: Anissa.

This test keeps the signature from drifting while the generation controller and Sara's
engine tests are written against it.
"""

import inspect

import pytest

from app.domain.types import ProjectSettings
from app.modules.generation.engine import NoAlternativeFound, generate


def test_generate_signature_matches_contract() -> None:
    params = inspect.signature(generate).parameters
    assert list(params) == [
        "students",
        "settings",
        "accepted_pairs",
        "time_limit_s",
        "seed",
        "avoid",
        "workers",
    ]
    defaults = {name: p.default for name, p in params.items() if p.default is not p.empty}
    assert defaults == {"time_limit_s": 50, "seed": 0, "avoid": (), "workers": 8}


def test_no_alternative_found_is_an_exception() -> None:
    assert issubclass(NoAlternativeFound, Exception)


def test_generate_rejects_a_class_that_cannot_be_split() -> None:
    # The service checks can_split first (REQ-43); the engine refuses too.
    with pytest.raises(ValueError):
        generate([], ProjectSettings(min_size=4, max_size=5), [])