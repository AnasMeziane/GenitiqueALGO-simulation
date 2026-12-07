import { annealingSummary } from "../lib/annealing";
import { factorial, humanTime, km, pct } from "../lib/format";
import type { ChapterDef } from "./context";
import { ChapterAcceptance, ChapterAnnealIdea, ChapterAnnealing } from "./chapters/Annealing";
import { ChapterSix } from "./chapters/Crossover";
import { ChapterEight, convergenceSummary } from "./chapters/Evolution";
import { ChapterThree } from "./chapters/Factorial";
import { ChapterOne, ChapterTwo } from "./chapters/Intro";
import { ChapterSeven } from "./chapters/Mutation";
import { ChapterFive, ChapterFour } from "./chapters/Population";
import { ChapterNine } from "./chapters/Race";
import { ChapterTen } from "./chapters/Verdict";

export const CHAPTERS: ChapterDef[] = [
  {
    id: "morning", number: 1, title: "Every morning, a bus leaves", Component: ChapterOne,
    beats: (b) => [
      { caption: `Marrakech, 7 a.m. Every morning a bus leaves its depot…`, duration: 6500 },
      { caption: "…and must end its trip at the company.", duration: 3500 },
      { caption: `On the way it collects ${b.scenario.employees.length} employees, each waiting at a pickup point on a real street.`, duration: 6000 },
      { caption: `One bus. ${b.scenario.employees.length} employees. One destination. Can we find the shortest pickup route?`, duration: 5500 },
    ],
  },
  {
    id: "inefficient", number: 2, title: "A very inefficient morning", Component: ChapterTwo,
    beats: (b) => [
      { caption: "Let's try a random pickup order. It is valid: every employee is collected exactly once.", duration: 5000 },
      { caption: "The bus follows the real one-way street network — not straight lines.", duration: 17500 },
      { caption: `Total: ${km(b.random_route.distance_m, 1)}. The yellow streets are driven more than once: ${km(b.random_route.repeated_length_m, 1)} of backtracking.`, duration: 7000 },
      { caption: "Re-driving a street is not re-visiting an employee — but it is wasted fuel and time.", duration: 5500 },
    ],
  },
  {
    id: "possibilities", number: 3, title: "Too many possibilities", Component: ChapterThree, dimMap: true,
    beats: (b) => [
      { caption: "Why not simply try every possible order and keep the shortest?", duration: 4000 },
      { caption: `With n employees there are n! orders. Watch it grow up to ${b.scenario.employees.length}.`, duration: 9000 },
      {
        caption: `Even at an optimistic billion routes per second, ${b.scenario.employees.length} employees would take ${humanTime(factorial(b.scenario.employees.length), 1e9)} — and each extra employee multiplies that. At 30 employees: ${humanTime(factorial(30), 1e9)}.`,
        duration: 8500,
      },
      { caption: "Exhaustive search is hopeless. We need a smarter way to search.", duration: 4500 },
    ],
  },
  {
    id: "evolve", number: 4, title: "What if routes could evolve?", Component: ChapterFour,
    beats: (b) => [
      { caption: "Idea: start with a whole population of random routes…", duration: 4500 },
      { caption: "Each route is a chromosome — the list of employees in pickup order. Hover a gene to find that employee on the map.", duration: 8000 },
      { caption: "Its fitness is how good it is: the shorter the road distance, the fitter the route.", duration: 6000 },
      { caption: `Together they form generation 0 — ${String(b.ga.config.population_size)} mostly terrible routes.`, duration: 5500 },
    ],
  },
  {
    id: "selection", number: 5, title: "Survival of the shorter routes", Component: ChapterFive,
    beats: () => [
      { caption: "Selection by tournament: draw a few random individuals…", duration: 4500 },
      { caption: "…the shortest one wins the right to reproduce.", duration: 4000 },
      { caption: "A second tournament picks the second parent.", duration: 5000 },
      { caption: "Good routes win often — but chance keeps weaker ones in the game, preserving diversity.", duration: 6500 },
    ],
  },
  {
    id: "crossover", number: 6, title: "Two parents, two children", Component: ChapterSix, dimMap: true,
    beats: () => [
      { caption: "Crossover combines two parents into two children.", duration: 4500 },
      { caption: "Child 1 keeps a block of Parent 1, then fills the gaps in Parent 2's order, skipping duplicates.", duration: 16000 },
      { caption: "Child 2 does the same with the roles swapped.", duration: 16000 },
      { caption: "Every child visits every employee exactly once. Now try your own crossover points.", duration: 8000 },
    ],
  },
  {
    id: "mutation", number: 7, title: "A little randomness", Component: ChapterSeven,
    beats: () => [
      { caption: "Mutation: a small random change to a child.", duration: 4000 },
      { caption: "Here two employees swap places. The route on the map changes with them.", duration: 6000 },
      { caption: "Other mutations reverse a stretch of the route, or move one employee elsewhere.", duration: 7500 },
      { caption: "Mutation can help or hurt — its role is to keep exploring new possibilities.", duration: 6000 },
    ],
  },
  {
    id: "generations", number: 8, title: "Generation after generation", Component: ChapterEight,
    beats: (b) => {
      const s = convergenceSummary(b.ga.snapshots);
      return [
        { caption: `Generation 0: the best of ${String(b.ga.config.population_size)} random routes.`, duration: 4000 },
        { caption: "Selection, crossover, mutation — repeated. This is the real recorded run, generation by generation.", duration: 22000 },
        { caption: `After ${s.generations} generations: ${s.improvementPct.toFixed(1)}% shorter than where we started.`, duration: 5000 },
        { caption: s.stagnantFor > 20 ? `No improvement in the last ${s.stagnantFor} generations: the population has converged — maybe on a local optimum.` : "It was still improving when the run ended.", duration: 7000 },
      ];
    },
  },
  {
    id: "annealing-idea", number: 9, title: "One route, slowly cooling", Component: ChapterAnnealIdea,
    beats: (b) => [
      { caption: "A very different idea comes from metallurgy: Simulated Annealing.", duration: 5500 },
      { caption: `No population this time. It keeps a single route — the random morning from the start, ${km(b.sa.initial.distance_m, 1)} — and keeps nudging it.`, duration: 7000 },
      { caption: "A nudge is a neighbour: a small change of the order. The simplest one swaps two employees.", duration: 7500 },
      { caption: "Other neighbours reverse a stretch of the route, or move one employee elsewhere.", duration: 9000 },
      { caption: "Every neighbour is scored with exactly the GA's road distance. Then a rule decides: keep it — or not?", duration: 6000 },
    ],
  },
  {
    id: "acceptance", number: 10, title: "Better? Keep it. Worse? Maybe.", Component: ChapterAcceptance,
    beats: (b) => [
      { caption: "Shorter neighbour? It is always accepted.", duration: 6000 },
      { caption: "Longer? It may still be accepted, with probability e^(−Δ/T). Here the dice said yes: the route got worse — on purpose.", duration: 9000 },
      { caption: "Another longer neighbour. This time the dice said no.", duration: 6500 },
      { caption: "T is the temperature, measured in metres like the routes. Hot: most uphill steps pass. Cold: almost none.", duration: 9000 },
      { caption: "Every mark is a real move of the recorded run. As it cools, only smaller and smaller detours get through.", duration: 9000 },
      { caption: `The start temperature is calibrated: ${b.sa.calibration.samples} test moves, a typical worsening move accepted ${Math.round(b.sa.calibration.target_acceptance * 100)}% of the time.`, duration: 9000 },
    ],
  },
  {
    id: "annealing", number: 11, title: "Annealing in action", Component: ChapterAnnealing,
    beats: (b) => {
      const s = annealingSummary(b.sa.snapshots);
      return [
        { caption: "Level 0: hot. The current route wanders — uphill as often as down.", duration: 4500 },
        { caption: "The real recorded run, temperature level by temperature level. Watch the dashed route calm down as it cools.", duration: 22000 },
        { caption: `Frozen: ${km(s.last.best_so_far_distance)} — ${pct(((b.sa.initial.distance_m - s.last.best_so_far_distance) / b.sa.initial.distance_m) * 100)} shorter than the random start, with the same ${b.sa.summary.evaluations.toLocaleString("en-US")} evaluations as the GA.`, duration: 6000 },
        { caption: "The current route was often worse than the best one already found — so SA always returns the best-so-far route.", duration: 8000 },
      ];
    },
  },
  {
    id: "race", number: 12, title: "The final race", Component: ChapterNine,
    beats: () => [
      { caption: "Three buses, same speed, same employees: the random order, the GA's best route and Simulated Annealing's best route.", duration: 5500 },
      { caption: "Go!", duration: 23000 },
      { caption: "Same bus, same streets — only the order changed. But one race is one seed.", duration: 7500 },
    ],
  },
  {
    id: "verdict", number: 13, title: "Evolution or annealing?", Component: ChapterTen, dimMap: true,
    beats: (b) => [
      { caption: "Two recorded runs. To compare algorithms we need many — with identical conditions.", duration: 6000 },
      { caption: `${b.benchmark.config.seeds.length} seeds per scenario, the same road matrix, the same budget, the same starting routes. Every dot is a real run.`, duration: 9000 },
      { caption: "How fast does each one improve, for the same number of route evaluations — and at what cost in time?", duration: 10000 },
      { caption: "Seed by seed, head to head — with a statistical test, and a look at how much the move choice matters.", duration: 11000 },
      { caption: "The verdict — written from the measured numbers.", duration: 14000 },
    ],
  },
];

// ------------------------------------------------------------------ story tracks
/** A story track is an ordered selection of chapters, chosen from the Home screen. */
export type TrackId = "full" | "ga" | "sa" | "compare";

export interface StoryTrack {
  id: TrackId;
  title: string;
  tagline: string;
  description: string;
  chapterIds: string[];
  /** a track that naturally follows this one, offered at the end */
  next?: TrackId;
}

const INTRO = ["morning", "inefficient", "possibilities"];

export const TRACKS: Record<TrackId, StoryTrack> = {
  ga: {
    id: "ga", title: "Genetic Algorithm", tagline: "A population of routes evolves",
    description: "Chromosomes, tournament selection, order crossover, mutation — and the recorded run, generation by generation.",
    chapterIds: [...INTRO, "evolve", "selection", "crossover", "mutation", "generations"], next: "sa",
  },
  sa: {
    id: "sa", title: "Simulated Annealing", tagline: "One route, slowly cooling",
    description: "Neighbour moves, the Metropolis rule, temperature and its calibration — and the recorded run, level by level.",
    chapterIds: [...INTRO, "annealing-idea", "acceptance", "annealing"], next: "compare",
  },
  compare: {
    id: "compare", title: "GA vs Simulated Annealing", tagline: "The race and the verdict",
    description: "Three buses on real streets, then ten seeds per scenario with the same budget, a statistical test and the conclusion.",
    chapterIds: ["race", "verdict"],
  },
  full: {
    id: "full", title: "The full story", tagline: "Everything, in order",
    description: "The problem, the Genetic Algorithm, Simulated Annealing, the race and the verdict.",
    chapterIds: CHAPTERS.map((c) => c.id),
  },
};

export const TRACK_ORDER: TrackId[] = ["ga", "sa", "compare", "full"];

export function isTrackId(x: string): x is TrackId {
  return Object.prototype.hasOwnProperty.call(TRACKS, x);
}

export function trackChapters(id: TrackId): ChapterDef[] {
  return TRACKS[id].chapterIds.map((cid) => {
    const c = CHAPTERS.find((x) => x.id === cid);
    if (!c) throw new Error(`unknown chapter ${cid}`);
    return c;
  });
}
