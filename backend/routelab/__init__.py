"""RouteLab — Genetic Algorithm vs Simulated Annealing on a real employee bus route.

The package is organised in layers that only depend "downwards":

    domain        -> pure value objects (locations, employees, routes)
    distance      -> DistanceProvider implementations + DistanceMatrix + geometry
    optimization  -> Genetic Algorithm and Simulated Annealing; both only see a DistanceMatrix
    simulation    -> typed events, snapshots and the SimulationEngine that records history
    scenarios     -> scenario generation, presets and the prepared-scenario cache
    benchmark     -> the BenchmarkRunner
    api           -> FastAPI application (thin adapter over the layers above)
"""

__version__ = "1.0.0"
