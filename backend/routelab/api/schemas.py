"""Pydantic API contracts."""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

ProviderName = Literal["road", "euclidean", "osrm"]
AlgorithmName = Literal["genetic", "simulated_annealing"]
MutationName = Literal["swap", "inversion", "insertion"]
NeighborhoodName = Literal["swap", "inversion", "insertion", "mixed"]


class LocationIn(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    label: str = ""


class EmployeeIn(BaseModel):
    id: Optional[str] = None
    name: str = Field(min_length=1, max_length=80)
    pickup: LocationIn


class BusIn(BaseModel):
    capacity: int = Field(default=50, ge=1, le=200)
    average_speed_kmh: float = Field(default=30.0, gt=0, le=130)


class ScenarioIn(BaseModel):
    name: str = Field(default="Custom scenario", max_length=120)
    city: str = "marrakech"
    description: str = ""
    station: LocationIn
    company: LocationIn
    employees: list[EmployeeIn] = Field(min_length=1)
    bus: BusIn = BusIn()

    @model_validator(mode="after")
    def _ids(self):
        ids = [e.id for e in self.employees if e.id]
        if len(ids) != len(set(ids)):
            raise ValueError("employee ids must be unique")
        return self


class PrepareIn(BaseModel):
    provider: ProviderName = "road"


class RandomPointsIn(BaseModel):
    city: str = "marrakech"
    count: int = Field(ge=1, le=60)
    seed: Optional[int] = None
    exclude: list[LocationIn] = []


class ValidateLocationsIn(BaseModel):
    city: str = "marrakech"
    locations: list[LocationIn] = Field(min_length=1, max_length=100)


class GAConfigIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    population_size: int = Field(default=100, ge=4, le=400)
    generations: int = Field(default=250, ge=0, le=2000)
    tournament_size: int = Field(default=3, ge=1, le=20)
    crossover_rate: float = Field(default=0.9, ge=0, le=1)
    mutation_rate: float = Field(default=0.3, ge=0, le=1)
    mutation_operator: MutationName = "inversion"
    elite_count: int = Field(default=2, ge=0, le=50)
    stagnation_limit: Optional[int] = Field(default=None, ge=1, le=2000)
    record_reproductions_per_generation: int = Field(default=1, ge=0, le=5)

    @model_validator(mode="after")
    def _consistency(self):
        if self.tournament_size > self.population_size:
            raise ValueError("tournament_size cannot exceed population_size")
        if self.elite_count >= self.population_size:
            raise ValueError("elite_count must be smaller than population_size")
        return self


class SAConfigIn(BaseModel):
    """Simulated Annealing settings. Temperatures are in metres (the objective's unit)."""

    model_config = ConfigDict(extra="forbid")
    initial_temperature: Optional[float] = Field(default=None, ge=0, le=1e7)  # None -> automatic calibration
    initial_acceptance: float = Field(default=0.8, gt=0, lt=1)
    calibration_samples: int = Field(default=100, ge=1, le=10_000)
    min_temperature: Optional[float] = Field(default=None, ge=0, le=1e7)
    final_temperature_ratio: float = Field(default=1e-3, gt=0, lt=1)
    cooling_schedule: Literal["geometric", "linear"] = "geometric"
    cooling_rate: Optional[float] = Field(default=None, gt=0, lt=1)
    linear_step: Optional[float] = Field(default=None, gt=0)
    iterations_per_temperature: int = Field(default=100, ge=1, le=100_000)
    max_iterations: Optional[int] = Field(default=25_000, ge=1, le=2_000_000)
    stagnation_limit: Optional[int] = Field(default=None, ge=1, le=2_000_000)
    neighborhood: NeighborhoodName = "swap"
    record_initial_moves: int = Field(default=40, ge=0, le=500)
    record_moves_per_level: int = Field(default=2, ge=0, le=20)
    trace_points: int = Field(default=1500, ge=0, le=5000)

    @model_validator(mode="after")
    def _temperatures(self):
        if (self.initial_temperature is not None and self.min_temperature is not None
                and self.min_temperature > self.initial_temperature):
            raise ValueError("min_temperature cannot exceed initial_temperature")
        return self


class OptimizationRunIn(BaseModel):
    scenario_id: str
    provider: ProviderName = "road"
    algorithm: AlgorithmName = "genetic"
    seed: Optional[int] = 42
    ga: GAConfigIn = GAConfigIn()
    sa: SAConfigIn = SAConfigIn()
    max_evaluations: Optional[int] = Field(default=None, ge=1, le=5_000_000)
    initial_genes: Optional[list[int]] = None  # optional explicit starting route


class GenesIn(BaseModel):
    genes: list[int]


class RouteGeometryIn(BaseModel):
    scenario_id: str
    provider: ProviderName = "road"
    genes: list[int]


class CrossoverLabIn(BaseModel):
    scenario_id: Optional[str] = None
    provider: ProviderName = "road"
    parent1: list[int]
    parent2: list[int]
    cut_start: int = Field(ge=0)
    cut_end: int = Field(ge=0)

    @field_validator("cut_end")
    @classmethod
    def _order(cls, v, info):
        if "cut_start" in info.data and v < info.data["cut_start"]:
            raise ValueError("cut_end must be >= cut_start")
        return v


class MutationLabIn(BaseModel):
    scenario_id: Optional[str] = None
    provider: ProviderName = "road"
    genes: list[int]
    operator: MutationName = "swap"
    positions: tuple[int, int]


class AnnealingMoveLabIn(BaseModel):
    """Score one neighbour move and its Metropolis acceptance probability at a given temperature."""

    scenario_id: str
    provider: ProviderName = "road"
    genes: list[int]
    operator: MutationName = "swap"
    positions: tuple[int, int]
    temperature: float = Field(ge=0, le=1e7)


class BenchmarkInstanceIn(BaseModel):
    scenario_id: Optional[str] = None
    provider: ProviderName = "road"
    synthetic_size: Optional[int] = Field(default=None, ge=2, le=60)
    synthetic_seed: int = 0
    asymmetry: float = Field(default=0.25, ge=0, le=1)

    @model_validator(mode="after")
    def _one(self):
        if (self.scenario_id is None) == (self.synthetic_size is None):
            raise ValueError("give exactly one of scenario_id or synthetic_size")
        return self


class BenchmarkRunIn(BaseModel):
    instances: list[BenchmarkInstanceIn] = Field(min_length=1, max_length=10)
    algorithms: list[AlgorithmName] = Field(default=["genetic", "simulated_annealing"], min_length=1)
    seeds: list[int] = Field(default=[0, 1, 2, 3, 4], min_length=1, max_length=30)
    evaluation_budget: int = Field(default=20_000, ge=100, le=500_000)
    ga: GAConfigIn = GAConfigIn()
    sa: SAConfigIn = SAConfigIn()
    shared_initial_route: bool = True


class JobOut(BaseModel):
    id: str
    kind: str
    status: str
    progress: float
    message: str = ""
    error: Optional[str] = None
    created_at: float
    finished_at: Optional[float] = None
