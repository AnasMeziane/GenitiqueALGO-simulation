from .base import BaseOptimizer, CancelToken, ConvergenceTracker, OptimizationHistory, OptimizationResult
from .baselines import (
    BruteForce,
    HeldKarp,
    NearestNeighbor,
    NearestNeighborTwoOpt,
    RandomSearch,
    held_karp,
    nearest_neighbor_route,
    two_opt,
    two_opt_delta,
)
from .genetic import GAConfig, GeneticAlgorithm
from .operators import (
    InsertionMutation,
    InversionMutation,
    OrderCrossover,
    SwapMutation,
    TournamentSelection,
    mutation_by_name,
)
from .population import Chromosome, Population, edge_diversity

OPTIMIZERS = {
    "genetic": GeneticAlgorithm,
    "random_search": RandomSearch,
    "nearest_neighbor": NearestNeighbor,
    "nearest_neighbor_2opt": NearestNeighborTwoOpt,
    "brute_force": BruteForce,
    "held_karp": HeldKarp,
}

__all__ = [
    "BaseOptimizer", "BruteForce", "CancelToken", "Chromosome", "ConvergenceTracker", "GAConfig",
    "GeneticAlgorithm", "HeldKarp", "InsertionMutation", "InversionMutation", "NearestNeighbor",
    "NearestNeighborTwoOpt", "OPTIMIZERS", "OptimizationHistory", "OptimizationResult", "OrderCrossover",
    "Population", "RandomSearch", "SwapMutation", "TournamentSelection", "edge_diversity", "held_karp",
    "mutation_by_name", "nearest_neighbor_route", "two_opt", "two_opt_delta",
]
