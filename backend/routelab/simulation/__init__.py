from .events import (
    ALL_EVENT_TYPES,
    BestSolutionImproved,
    ChildGenerated,
    CrossoverStarted,
    ElitePreserved,
    EventListener,
    FitnessEvaluated,
    GenerationCompleted,
    MutationApplied,
    OptimizationCompleted,
    ParentsSelected,
    PopulationInitialized,
    SegmentInherited,
    SimulationEvent,
)
from .records import (
    ChildTrace,
    CrossoverTrace,
    FillStep,
    GenerationSnapshot,
    MutationRecord,
    ReproductionEvent,
    TournamentRecord,
)

__all__ = [
    "ALL_EVENT_TYPES", "BestSolutionImproved", "ChildGenerated", "ChildTrace", "CrossoverStarted", "CrossoverTrace",
    "ElitePreserved", "EventListener", "FillStep", "FitnessEvaluated", "GenerationCompleted", "GenerationSnapshot",
    "MutationApplied", "MutationRecord", "OptimizationCompleted", "ParentsSelected", "PopulationInitialized",
    "ReproductionEvent", "SegmentInherited", "SimulationEngine", "SimulationEvent", "SimulationRun",
    "TournamentRecord",
]


def __getattr__(name):  # lazy: the engine depends on optimization, which depends on these records
    if name in ("SimulationEngine", "SimulationRun"):
        from . import engine

        return getattr(engine, name)
    raise AttributeError(name)
