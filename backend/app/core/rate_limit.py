"""Rate limits for the public auth endpoints (SEC-1, roadmap "basic protection"). Owner: Yosr.

The contract (docs/api/openapi.yaml) allows 429 RATE_LIMITED with details.retryAfterSeconds on
register, resend-verification, login and forgot-password. These four call `check()` first:

    rate_limit.check(rate_limit.LOGIN_IP, client_ip(request))
    rate_limit.check(rate_limit.LOGIN_EMAIL, email)       # counts failed logins only
    rate_limit.record(rate_limit.LOGIN_EMAIL, email)      # after a wrong password
    rate_limit.clear(rate_limit.LOGIN_EMAIL, email)       # after a successful login

Limits are per email address (the real protection: guessing one account's password,
flooding one mailbox) and per client IP (generous, a cap against scripts). Counting is in
memory, in a sliding window: the API runs as one process on one server (D35), so no shared
store is needed. A restart forgets the counters, which is acceptable for this purpose.

Every limited answer is the same for existing and unknown addresses, so a 429 reveals
nothing about which accounts exist (REQ-1, REQ-5). Time comes from core.clock, so tests
can move it. Tests reset the counters between tests (tests/conftest.py).
"""

from __future__ import annotations

import math
import threading
from collections import deque
from dataclasses import dataclass
from datetime import datetime, timedelta

from fastapi import Request

from app.core import clock
from app.core.config import get_settings
from app.core.errors import AppError


@dataclass(frozen=True)
class Rule:
    name: str
    limit: int
    window: timedelta


# Per email: what an attacker or a mistake can do to one account or one mailbox.
LOGIN_EMAIL = Rule("login-email", 5, timedelta(minutes=15))  # failed logins
RESEND_EMAIL = Rule("resend-email", 3, timedelta(minutes=15))
FORGOT_EMAIL = Rule("forgot-email", 3, timedelta(minutes=15))
# Per client IP: generous, because a classroom or a proxy can share one address.
LOGIN_IP = Rule("login-ip", 50, timedelta(minutes=15))
REGISTER_IP = Rule("register-ip", 30, timedelta(hours=1))
RESEND_IP = Rule("resend-ip", 20, timedelta(minutes=15))
FORGOT_IP = Rule("forgot-ip", 20, timedelta(minutes=15))

_MAX_KEYS = 10_000  # sweep old keys when the table grows past this

_lock = threading.Lock()
_hits: dict[tuple[str, str], deque[datetime]] = {}


def client_ip(request: Request) -> str:
    """The address the request came from, as the server sees it."""
    return request.client.host if request.client else "unknown"


def _key(rule: Rule, subject: str) -> tuple[str, str]:
    return rule.name, subject.strip().lower()


def _recent(key: tuple[str, str], rule: Rule, now: datetime) -> deque[datetime]:
    hits = _hits.setdefault(key, deque())
    while hits and hits[0] <= now - rule.window:
        hits.popleft()
    return hits


def _too_many(rule: Rule, hits: deque[datetime], now: datetime) -> AppError:
    wait = (hits[0] + rule.window - now).total_seconds()
    seconds = max(1, math.ceil(wait))
    return AppError(
        "RATE_LIMITED",
        429,
        details={"retryAfterSeconds": seconds},
        headers={"Retry-After": str(seconds)},
    )


def _sweep(now: datetime) -> None:
    if len(_hits) <= _MAX_KEYS:
        return
    longest = max(r.window for r in _RULES)
    for key in [k for k, v in _hits.items() if not v or v[-1] <= now - longest]:
        del _hits[key]


def check(rule: Rule, subject: str, *, count: bool = True) -> None:
    """Raise 429 RATE_LIMITED if `subject` already used up `rule`; otherwise count this
    attempt (unless count=False, for rules that only count failures)."""
    if not get_settings().rate_limit_enabled:
        return
    now = clock.now()
    with _lock:
        key = _key(rule, subject)
        hits = _recent(key, rule, now)
        if len(hits) >= rule.limit:
            raise _too_many(rule, hits, now)
        if count:
            hits.append(now)
        _sweep(now)


def record(rule: Rule, subject: str) -> None:
    """Count one attempt without checking (for example a failed login)."""
    if not get_settings().rate_limit_enabled:
        return
    now = clock.now()
    with _lock:
        _recent(_key(rule, subject), rule, now).append(now)


def clear(rule: Rule, subject: str) -> None:
    """Forget the attempts of `subject` (for example after a successful login)."""
    with _lock:
        _hits.pop(_key(rule, subject), None)


def reset() -> None:
    """Tests only: forget everything."""
    with _lock:
        _hits.clear()


_RULES = (LOGIN_EMAIL, RESEND_EMAIL, FORGOT_EMAIL, LOGIN_IP, REGISTER_IP, RESEND_IP, FORGOT_IP)
