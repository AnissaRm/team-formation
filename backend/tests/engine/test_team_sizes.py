from app.modules.generation.engine import can_split, suggest_ranges, team_sizes


def test_can_split_srs_example_is_impossible() -> None:
    # Generate Teams alternate flow 6a: 7 students with teams of 4 to 5.
    assert not can_split(7, 4, 5)


def test_can_split_normal_class() -> None:
    assert can_split(58, 4, 5)


def test_can_split_rejects_empty_class_and_bad_range() -> None:
    assert not can_split(0, 4, 5)
    assert not can_split(10, 5, 4)


def test_d4_fewest_teams_balanced_sizes() -> None:
    sizes = team_sizes(58, 4, 5)
    assert sizes == [5] * 10 + [4] * 2
    assert sum(sizes) == 58


def test_d4_sizes_differ_by_at_most_one() -> None:
    for n in range(12, 101):
        sizes = team_sizes(n, 4, 5)
        assert sum(sizes) == n
        assert max(sizes) - min(sizes) <= 1
        assert all(4 <= s <= 5 for s in sizes)


def test_suggest_ranges_for_impossible_split() -> None:
    assert suggest_ranges(7, 4, 5) == [(3, 5), (4, 7), (3, 6)]
    for lo, hi in suggest_ranges(7, 4, 5):
        assert can_split(7, lo, hi)