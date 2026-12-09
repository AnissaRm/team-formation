"""REQ-2: the role comes from the exact domain after the @ (ten tricky addresses)."""

from __future__ import annotations

import pytest

from app.modules.auth.service import role_for_email


@pytest.mark.parametrize(
    ("email", "role"),
    [
        ("ali@std.medipol.edu.tr", "student"),
        ("Ali.Veli@STD.Medipol.EDU.TR", "student"),  # case does not matter
        ("hoca@medipol.edu.tr", "instructor"),
        ("x@std.medipol.edu.tr ", "student"),  # trailing space from a paste
        ("x@evil-medipol.edu.tr", None),  # look-alike prefix
        ("x@evilmedipol.edu.tr", None),
        ("x@medipol.edu.tr.evil.com", None),  # look-alike suffix
        ("x@sub.std.medipol.edu.tr", None),  # subdomain is a different domain
        ("x@std.medipol.edu", None),
        ("std.medipol.edu.tr@gmail.com", None),  # the domain is after the last @
        ("x@std.medipol.edu.tr.", None),  # trailing dot
        ("no-at-sign.std.medipol.edu.tr", None),
    ],
)
def test_role_for_email(email, role):
    assert role_for_email(email) == role
