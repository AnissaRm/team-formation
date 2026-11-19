"""The only place where the application reads the current time. Owner: Yosr.

Always call clock.now() instead of datetime.now(), so that tests can move the clock
across a profile lock date.
"""

from datetime import UTC, datetime


def now() -> datetime:
    return datetime.now(UTC)
