"""The only place the back end reads the current time.

Rule (Back-End tab): call core.clock.now(), never datetime.now(), so tests can move
the clock across a lock date.

    from app.core import clock
    clock.now()                     # aware datetime in UTC

    # in tests
    clock.set_now(datetime(2026, 12, 1, 9, tzinfo=timezone.utc))
    clock.advance(hours=25)
    clock.reset()
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

_frozen: datetime | None = None


def now() -> datetime:
    """Current time as a timezone-aware UTC datetime (decision D18: store UTC)."""
    return _frozen if _frozen is not None else datetime.now(timezone.utc)


def set_now(value: datetime) -> None:
    """Tests only: freeze the clock at `value` (must be timezone-aware)."""
    global _frozen
    if value.tzinfo is None:
        raise ValueError("clock.set_now needs a timezone-aware datetime")
    _frozen = value.astimezone(timezone.utc)


def advance(**delta: float) -> datetime:
    """Tests only: move a frozen clock forward, e.g. advance(days=1). Freezes it first if needed."""
    set_now(now() + timedelta(**delta))
    return now()


def reset() -> None:
    """Tests only: go back to the real time."""
    global _frozen
    _frozen = None
