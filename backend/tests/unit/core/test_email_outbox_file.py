"""EMAIL_OUTBOX_FILE: the console backend writes each email as one JSON line, so the
Playwright tests can read the verification link. Never allowed in production."""

from __future__ import annotations

import json

import pytest

from app.core import email
from app.core.config import Settings, get_settings


@pytest.fixture
def outbox_file(tmp_path, monkeypatch):
    path = tmp_path / "outbox.jsonl"
    monkeypatch.setenv("EMAIL_BACKEND", "console")
    monkeypatch.setenv("EMAIL_OUTBOX_FILE", str(path))
    get_settings.cache_clear()
    yield path
    get_settings.cache_clear()


def test_console_backend_appends_one_json_line_per_email(outbox_file):
    params = {"name": "Ali", "hours": "24", "link": "http://localhost:5173/verify?token=abc"}
    email.send_email("ali@std.medipol.edu.tr", "verify_email", params)
    email.send_email("ali@std.medipol.edu.tr", "reset_password", {**params, "hours": "1"})

    lines = [json.loads(line) for line in outbox_file.read_text().splitlines()]
    assert [m["template"] for m in lines] == ["verify_email", "reset_password"]
    assert lines[0] == {
        "to": "ali@std.medipol.edu.tr",
        "template": "verify_email",
        "params": params,
    }


def test_no_file_when_not_set(tmp_path, monkeypatch):
    monkeypatch.setenv("EMAIL_BACKEND", "console")
    monkeypatch.delenv("EMAIL_OUTBOX_FILE", raising=False)
    monkeypatch.chdir(tmp_path)
    get_settings.cache_clear()
    try:
        email.send_email(
            "a@std.medipol.edu.tr", "verify_email", {"name": "A", "hours": "24", "link": "x"}
        )
    finally:
        get_settings.cache_clear()
    assert list(tmp_path.iterdir()) == []


def test_outbox_file_refused_in_production():
    with pytest.raises(ValueError, match="EMAIL_OUTBOX_FILE"):
        Settings(app_env="production", secret_key="x" * 40, email_outbox_file="/tmp/outbox.jsonl")
