import numpy as np
import pytest

from routelab.optimization import (
    InsertionMutation,
    InversionMutation,
    OrderCrossover,
    SwapMutation,
    TournamentSelection,
    mutation_by_name,
)
from routelab.optimization.rand import BufferedRandom

from .conftest import random_perm


def test_order_crossover_textbook_example():
    p1 = (1, 2, 3, 4, 5, 6, 7, 8, 9)
    p2 = (9, 3, 7, 8, 2, 6, 5, 1, 4)
    t = OrderCrossover().crossover(p1, p2, np.random.default_rng(0), cut=(3, 5))
    # child1 keeps 4 5 6 at positions 3..5, then scans p2 circularly from index 6:
    # 5 1 4 9 3 7 8 2 6 -> skip 5, place 1@6, skip 4, 9@7, 3@8, 7@0, 8@1, 2@2, skip 6
    assert t.child1.genes == (7, 8, 2, 4, 5, 6, 1, 9, 3)
    assert t.child1.genes == _reference_ox(p1, p2, 3, 5)
    assert t.child2.genes == _reference_ox(p2, p1, 3, 5)


def _reference_ox(seg, fill, a, b):
    """Independent, obviously-correct OX1 implementation used as an oracle."""
    n = len(seg)
    middle = list(seg[a:b + 1])
    rest = [fill[(b + 1 + k) % n] for k in range(n)]
    rest = [g for g in rest if g not in middle]
    child = [None] * n
    child[a:b + 1] = middle
    pos = [(b + 1 + k) % n for k in range(n - len(middle))]
    for p, g in zip(pos, rest):
        child[p] = g
    return tuple(child)


@pytest.mark.parametrize("seed", range(200))
def test_order_crossover_always_valid_and_matches_oracle(seed):
    rng = np.random.default_rng(seed)
    n = int(rng.integers(2, 25))
    p1, p2 = random_perm(n, rng), random_perm(n, rng)
    t = OrderCrossover().crossover(p1, p2, rng)
    for child, seg, fill in ((t.child1, p1, p2), (t.child2, p2, p1)):
        assert sorted(child.genes) == list(range(1, n + 1)), "every employee exactly once"
        assert child.genes == _reference_ox(seg, fill, t.cut_start, t.cut_end)
        # the trace replays exactly into the child
        rebuilt = [None] * n
        for p in child.inherited_positions:
            rebuilt[p] = seg[p]
        for s in child.steps:
            assert fill[s.donor_position] == s.gene
            if s.action == "place":
                assert rebuilt[s.child_position] is None
                rebuilt[s.child_position] = s.gene
            else:
                assert s.gene in seg[t.cut_start:t.cut_end + 1]
        assert tuple(rebuilt) == child.genes
        assert len(child.steps) == n  # full circular scan of the other parent
    # fast path gives identical children
    assert OrderCrossover.fast_child(p1, p2, t.cut_start, t.cut_end) == t.child1.genes
    assert OrderCrossover.fast_child(p2, p1, t.cut_start, t.cut_end) == t.child2.genes


def test_crossover_rejects_mismatched_parents():
    with pytest.raises(ValueError):
        OrderCrossover().crossover((1, 2, 3), (1, 2, 4), np.random.default_rng(0))
    with pytest.raises(ValueError):
        OrderCrossover().crossover((1, 2, 3), (3, 2, 1), np.random.default_rng(0), cut=(2, 1))


def test_identical_parents_give_identical_children():
    p = (3, 1, 2, 5, 4)
    t = OrderCrossover().crossover(p, p, np.random.default_rng(1))
    assert t.child1.genes == p and t.child2.genes == p


def test_swap_mutation():
    r = SwapMutation().mutate((1, 2, 3, 4, 5), np.random.default_rng(0), positions=(1, 3))
    assert r.after == (1, 4, 3, 2, 5) and r.before == (1, 2, 3, 4, 5)


def test_inversion_mutation():
    r = InversionMutation().mutate((1, 2, 3, 4, 5), np.random.default_rng(0), positions=(3, 0))
    assert r.after == (4, 3, 2, 1, 5)


def test_insertion_mutation():
    r = InsertionMutation().mutate((1, 2, 3, 4, 5), np.random.default_rng(0), positions=(0, 3))
    assert r.after == (2, 3, 4, 1, 5)


@pytest.mark.parametrize("name", ["swap", "inversion", "insertion"])
def test_mutations_preserve_permutation(name):
    rng = BufferedRandom(3)
    op = mutation_by_name(name)
    for _ in range(300):
        g = random_perm(12, rng.generator)
        r = op.mutate(g, rng)
        assert sorted(r.after) == list(range(1, 13))
        assert r.after != r.before or name == "insertion"


def test_mutation_invalid_positions():
    with pytest.raises(ValueError):
        SwapMutation().mutate((1, 2, 3), np.random.default_rng(0), positions=(1, 1))
    with pytest.raises(ValueError):
        mutation_by_name("scramble")


def test_tournament_winner_is_shortest_participant():
    pop = [random_perm(6, np.random.default_rng(i)) for i in range(10)]
    dists = np.arange(10, 0, -1, dtype=float) * 100
    sel = TournamentSelection(4)
    rng = BufferedRandom(0)
    for _ in range(100):
        rec = sel.select(pop, dists, rng)
        assert len(set(rec.participant_indices)) == 4
        assert rec.distances[rec.winner_position] == min(rec.distances)
        assert rec.winner == pop[rec.participant_indices[rec.winner_position]]


def test_tournament_selection_pressure_but_diversity():
    """Better individuals win more often, but the worst-but-one still wins sometimes."""
    dists = np.arange(1, 21, dtype=float)
    sel = TournamentSelection(3)
    rng = BufferedRandom(1)
    wins = np.zeros(20)
    for _ in range(20_000):
        idx, w = sel.select_indices(dists, rng)
        wins[idx[w]] += 1
    assert wins[0] > wins[5] > wins[15]
    assert wins[17] > 0  # a weak individual can still reproduce
    # with 3 distinct participants the two worst can never win
    assert wins[18] == 0 and wins[19] == 0
