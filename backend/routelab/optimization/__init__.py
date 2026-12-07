from .acceptance import AcceptanceCriterion, AcceptanceDecision, MetropolisAcceptanceCriterion, metropolis_probability
from .annealing import AnnealingHistory, AnnealingState, SAConfig, SimulatedAnnealing, random_route
from .base import BaseOptimizer, CancelToken, ConvergenceTracker, OptimizationHistory, OptimizationResult
from .cooling import CoolingSchedule, GeometricCoolingSchedule, LinearCoolingSchedule
from .genetic import GAConfig, GeneticAlgorithm
from .neighborhood import (
    InsertionNeighborhood,
    InversionNeighborhood,
    MixedNeighborhood,
    NeighborhoodOperator,
    SwapNeighborhood,
    neighborhood_by_name,
)
from .objective import RouteObjective
from .operators import (
    InsertionMutation,
    InversionMutation,
    OrderCrossover,
    SwapMutation,
    TournamentSelection,
    mutation_by_name,
)
from .population import Chromosome, Population, edge_diversity

# The only two competing optimizers. Both implement BaseOptimizer and return OptimizationResult.
OPTIMIZERS = {
    "genetic": GeneticAlgorithm,
    "simulated_annealing": SimulatedAnnealing,
}

__all__ = [
    "AcceptanceCriterion", "AcceptanceDecision", "AnnealingHistory", "AnnealingState", "BaseOptimizer",
    "CancelToken", "Chromosome", "ConvergenceTracker", "CoolingSchedule", "GAConfig", "GeneticAlgorithm",
    "GeometricCoolingSchedule", "InsertionMutation", "InsertionNeighborhood", "InversionMutation",
    "InversionNeighborhood", "LinearCoolingSchedule", "MetropolisAcceptanceCriterion", "MixedNeighborhood",
    "NeighborhoodOperator", "OPTIMIZERS", "OptimizationHistory", "OptimizationResult", "OrderCrossover",
    "Population", "RouteObjective", "SAConfig", "SimulatedAnnealing", "SwapMutation", "SwapNeighborhood",
    "TournamentSelection", "edge_diversity", "metropolis_probability", "mutation_by_name",
    "neighborhood_by_name", "random_route",
]
