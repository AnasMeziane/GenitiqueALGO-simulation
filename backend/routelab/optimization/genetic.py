"""The Genetic Algorithm.

Generational GA with elitism:

    P(0) = random permutations
    repeat:
        keep the ``elite_count`` best individuals unchanged
        while the new population is not full:
            parent1 = tournament(P), parent2 = tournament(P)
            with prob. crossover_rate: (child1, child2) = OX(parent1, parent2) else copies
            each child: with prob. mutation_rate apply the mutation operator
        evaluate children (matrix lookups only)
    until generations / evaluation budget / stagnation / cancellation

All randomness comes from one ``numpy.random.Generator`` seeded by ``seed``,
so a run is exactly reproducible.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Optional

import numpy as np

from ..distance.matrix import DistanceMatrix
from ..domain.problem import Route
from ..simulation.events import (
    BestSolutionImproved,
    CrossoverStarted,
    ElitePreserved,
    FitnessEvaluated,
    GenerationCompleted,
    MutationApplied,
    OptimizationCompleted,
    ParentsSelected,
    PopulationInitialized,
    child_events,
)
from ..simulation.records import GenerationSnapshot, Genes, ReproductionEvent
from .base import BaseOptimizer, CancelToken, ConvergenceTracker, OptimizationHistory, OptimizationResult
from .operators import OrderCrossover, TournamentSelection, mutation_by_name
from .rand import BufferedRandom
from .population import Chromosome, Population, edge_diversity


@dataclass(frozen=True)
class GAConfig:
    population_size: int = 100
    generations: int = 250
    tournament_size: int = 3
    crossover_rate: float = 0.9
    mutation_rate: float = 0.3
    mutation_operator: str = "inversion"
    elite_count: int = 2
    stagnation_limit: Optional[int] = None  # stop after this many generations without improvement
    record_reproductions_per_generation: int = 1
    record_population_distances: bool = True

    def __post_init__(self) -> None:
        if self.population_size < 4:
            raise ValueError("population_size must be >= 4")
        if self.generations < 0:
            raise ValueError("generations must be >= 0")
        if not 1 <= self.tournament_size <= self.population_size:
            raise ValueError("tournament_size must be in [1, population_size]")
        for name in ("crossover_rate", "mutation_rate"):
            v = getattr(self, name)
            if not 0.0 <= v <= 1.0:
                raise ValueError(f"{name} must be within [0, 1]")
        if not 0 <= self.elite_count < self.population_size:
            raise ValueError("elite_count must be in [0, population_size)")
        mutation_by_name(self.mutation_operator)  # validates the name
        if self.record_reproductions_per_generation < 0:
            raise ValueError("record_reproductions_per_generation must be >= 0")


class GeneticAlgorithm(BaseOptimizer):
    name = "genetic"
    label = "Genetic Algorithm"
    stochastic = True

    def __init__(self, config: GAConfig | None = None, selection=None, crossover=None, mutation=None):
        self.config = config or GAConfig()
        self.selection = selection or TournamentSelection(self.config.tournament_size)
        self.crossover_op = crossover or OrderCrossover()
        self.mutation_op = mutation or mutation_by_name(self.config.mutation_operator)

    # ------------------------------------------------------------------ main loop
    def optimize(self, matrix: DistanceMatrix, *, seed=None, max_evaluations=None, listener=None,
                 cancel: Optional[CancelToken] = None, initial_solution=None) -> OptimizationResult:
        cfg = self.config
        matrix.validate_reachability()
        n = matrix.n_employees
        rng = BufferedRandom(np.random.default_rng(seed))
        t0 = self._clock()
        tracker = ConvergenceTracker(max_evaluations)
        history = OptimizationHistory()

        # --- initial population
        init_size = cfg.population_size
        if max_evaluations is not None:
            init_size = max(2, min(init_size, max_evaluations))
        genes_arr = np.array([rng.permutation(n) + 1 for _ in range(init_size)], dtype=np.int64)
        if initial_solution is not None:  # shared starting route: it joins the random initial population
            Route.validate_genes(initial_solution, n)
            genes_arr[0] = np.asarray(initial_solution, dtype=np.int64)
        dists = matrix.batch_route_lengths(genes_arr)
        pop = Population([Chromosome(tuple(int(x) for x in g), float(d)) for g, d in zip(genes_arr, dists)])
        for c in pop.members:
            tracker.observe(c.genes, c.distance)
        self._emit(listener, PopulationInitialized(0, tuple(pop.genes)))
        self._emit(listener, FitnessEvaluated(0, tuple(float(x) for x in pop.distances), tracker.evaluations))
        prev_best = float("inf")
        snap = self._snapshot(0, pop, tracker, t0, improved=True, prev_best=prev_best)
        history.snapshots.append(snap)
        prev_best = tracker.best_distance
        self._emit(listener, BestSolutionImproved(0, tracker.best_genes, tracker.best_distance, None))
        self._emit(listener, GenerationCompleted(0, snap))

        stagnant = 0
        status = "completed"
        generation = 0
        n_children = cfg.population_size - cfg.elite_count
        while generation < cfg.generations:
            if self._check(cancel):
                status = "cancelled"
                break
            if tracker.exhausted:
                break
            if cfg.stagnation_limit is not None and stagnant >= cfg.stagnation_limit:
                break
            remaining = tracker.remaining()
            budget_children = n_children if remaining is None else min(n_children, remaining)
            parent_gen = generation
            generation += 1

            elites = pop.elites(cfg.elite_count)
            self._emit(listener, ElitePreserved(generation, tuple(e.genes for e in elites),
                                                tuple(e.distance for e in elites)))
            children: list[Genes] = []
            pending: list[dict] = []  # recorded reproductions, finished after evaluation
            pop_genes = pop.genes
            pop_d = pop.distances.tolist()
            repro_idx = 0
            while len(children) < budget_children:
                recording = repro_idx < cfg.record_reproductions_per_generation
                i1, w1 = self.selection.select_indices(pop_d, rng)
                i2, w2 = self.selection.select_indices(pop_d, rng)
                p1, p2 = pop_genes[i1[w1]], pop_genes[i2[w2]]
                trace = None
                if rng.random() < cfg.crossover_rate and n >= 2:
                    if recording:
                        trace = self.crossover_op.crossover(p1, p2, rng)
                        c1, c2 = trace.child1.genes, trace.child2.genes
                    else:
                        c1, c2 = self.crossover_op.children(p1, p2, rng)
                else:
                    c1, c2 = p1, p2
                muts = []
                finals = []
                for c in (c1, c2):
                    if n >= 2 and rng.random() < cfg.mutation_rate:
                        m = self.mutation_op.mutate(c, rng)
                        muts.append(m)
                        finals.append(m.after)
                    else:
                        muts.append(None)
                        finals.append(c)
                if recording:
                    t1 = self.selection.record(pop_genes, pop_d, i1, w1)
                    t2 = self.selection.record(pop_genes, pop_d, i2, w2)
                    pending.append(dict(index=repro_idx, t=(t1, t2), trace=trace, before=(c1, c2),
                                        muts=tuple(muts), finals=tuple(finals),
                                        child_slots=(len(children), len(children) + 1)))
                children.extend(finals)
                repro_idx += 1
            children = children[:budget_children]

            # --- evaluation (matrix lookups only)
            ch_arr = np.array(children, dtype=np.int64)
            ch_d = matrix.batch_route_lengths(ch_arr)
            for g, d in zip(children, ch_d):
                tracker.observe(g, float(d))
            new_members = list(elites) + [Chromosome(g, float(d)) for g, d in zip(children, ch_d)]
            pop = Population(new_members)
            self._emit(listener, FitnessEvaluated(generation, tuple(float(x) for x in pop.distances),
                                                  tracker.evaluations))

            for rec in pending:
                ev = self._finish_reproduction(parent_gen, rec, ch_d, matrix, listener)
                history.reproductions.append(ev)

            improved = tracker.best_distance < prev_best - 1e-9
            prev_best_before = history.snapshots[-1].best_so_far_distance
            snap = self._snapshot(generation, pop, tracker, t0, improved=improved, prev_best=prev_best)
            prev_best = tracker.best_distance
            history.snapshots.append(snap)
            if improved:
                stagnant = 0
                self._emit(listener, BestSolutionImproved(generation, tracker.best_genes, tracker.best_distance,
                                                          prev_best_before))
            else:
                stagnant += 1
            self._emit(listener, GenerationCompleted(generation, snap))

        runtime = self._clock() - t0
        self._emit(listener, OptimizationCompleted(generation, tracker.best_genes, tracker.best_distance,
                                                   tracker.evaluations, runtime, status))
        return OptimizationResult(
            algorithm=self.name, best_genes=tracker.best_genes, best_distance=tracker.best_distance,
            evaluations=tracker.evaluations, runtime_s=runtime, seed=seed, status=status,
            convergence=tracker.finish(), config=asdict(cfg), history=history,
            extra={"generations_run": generation},
        )

    # ------------------------------------------------------------------ helpers
    def _finish_reproduction(self, parent_gen, rec, ch_d, matrix, listener) -> ReproductionEvent:
        idx = rec["index"]
        t1, t2 = rec["t"]
        trace = rec["trace"]
        gen = parent_gen + 1
        dist_final = []
        for slot, genes in zip(rec["child_slots"], rec["finals"]):
            dist_final.append(float(ch_d[slot]) if slot < len(ch_d) else matrix.route_length(genes))
        ev = ReproductionEvent(
            generation=parent_gen, index=idx, tournaments=(t1, t2),
            parent1=t1.winner, parent2=t2.winner,
            parent_distances=(t1.distances[t1.winner_position], t2.distances[t2.winner_position]),
            crossover=trace,
            children_before_mutation=rec["before"],
            distances_before_mutation=tuple(matrix.route_length(c) for c in rec["before"]),  # type: ignore[arg-type]
            mutations=rec["muts"], children=rec["finals"], child_distances=tuple(dist_final),  # type: ignore[arg-type]
        )
        self._emit(listener, ParentsSelected(gen, idx, (t1, t2)))
        if trace is not None:
            self._emit(listener, CrossoverStarted(gen, idx, trace.operator, trace.parent1, trace.parent2,
                                                  trace.cut_start, trace.cut_end))
            for i, ct in enumerate((trace.child1, trace.child2), start=1):
                for e in child_events(gen, idx, ct, i):
                    self._emit(listener, e)
        for i, m in enumerate(rec["muts"], start=1):
            if m is not None:
                self._emit(listener, MutationApplied(gen, idx, i, m))
        return ev

    def _snapshot(self, generation, pop: Population, tracker, t0, improved, prev_best) -> GenerationSnapshot:
        s = pop.stats()
        best = pop.best()
        return GenerationSnapshot(
            generation=generation,
            best_genes=best.genes, best_distance=best.distance,
            best_so_far_genes=tracker.best_genes, best_so_far_distance=tracker.best_distance,
            mean_distance=s["mean"], std_distance=s["std"], median_distance=s["median"],
            worst_distance=s["worst"], quantiles=s["quantiles"],
            diversity=edge_diversity(pop.genes, seed=generation),
            unique_ratio=pop.unique_ratio(),
            evaluations=tracker.evaluations, elapsed_s=self._clock() - t0, improved=improved,
            population_distances=(tuple(sorted(int(round(x)) for x in pop.distances))
                                  if self.config.record_population_distances else None),
        )
