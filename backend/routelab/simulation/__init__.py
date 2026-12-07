from .events import (
    ALL_EVENT_TYPES,
    GA_EVENT_TYPES,
    SA_EVENT_TYPES,
    AnnealingStarted,
    BestSolutionImproved,
    ChildGenerated,
    CrossoverStarted,
    ElitePreserved,
    EventListener,
    FitnessEvaluated,
    GenerationCompleted,
    MoveEvaluated,
    MutationApplied,
    OptimizationCompleted,
    ParentsSelected,
    PopulationInitialized,
    SegmentInherited,
    SimulationEvent,
    TemperatureLevelCompleted,
)
from .records import (
    AnnealingEvent,
    AnnealingSnapshot,
    ChildTrace,
    CrossoverTrace,
    FillStep,
    GenerationSnapshot,
    MutationRecord,
    ReproductionEvent,
    TemperatureCalibration,
    TournamentRecord,
)

__all__ = [
    "ALL_EVENT_TYPES", "GA_EVENT_TYPES", "SA_EVENT_TYPES", "AnnealingEvent", "AnnealingSnapshot", "AnnealingStarted", "MoveEvaluated",
    "TemperatureCalibration", "TemperatureLevelCompleted", "BestSolutionImproved", "ChildGenerated", "ChildTrace", "CrossoverStarted", "CrossoverTrace",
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
