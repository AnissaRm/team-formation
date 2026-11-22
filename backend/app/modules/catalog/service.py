"""Business rules of the `catalog` module (REQ-9, REQ-34). Owner: Sara.

Sprint 1, part 1: how names are compared. The list and add endpoints are added once the
catalog repository (Yosr) and the auth dependencies (core/) are merged.
"""


def name_key(name: str) -> str:
    """The comparison key stored in the unique `name_key` column (REQ-34).

    Two names are the same entry when their keys are equal, ignoring upper and lower case and
    outer spaces: "Python", " python ", "PYTHON" -> "python". The name itself is stored as
    typed (without outer spaces), so the list shows the instructor's spelling.
    """
    return name.strip().lower()
