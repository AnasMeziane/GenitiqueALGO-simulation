import { factorial, humanTime, km } from "../lib/format";
import type { ChapterDef } from "./context";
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
    id: "race", number: 9, title: "The final race", Component: ChapterNine,
    beats: () => [
      { caption: "Two buses, same speed, same employees. Bus A: the random order. Bus B: the GA's best route.", duration: 4500 },
      { caption: "Go!", duration: 23000 },
      { caption: "Same bus, same streets — only the order changed.", duration: 7000 },
    ],
  },
  {
    id: "verdict", number: 10, title: "Did evolution really win?", Component: ChapterTen, dimMap: true,
    beats: () => [
      { caption: "A fair test: four algorithms, the same road matrix, the same evaluation budget, ten seeds.", duration: 6000 },
      { caption: "Solution quality: every dot is a real run.", duration: 9000 },
      { caption: "Speed is a separate question — and the algorithm race shows how each one searches.", duration: 10000 },
      { caption: "The verdict — written from the measured numbers.", duration: 14000 },
    ],
  },
];
