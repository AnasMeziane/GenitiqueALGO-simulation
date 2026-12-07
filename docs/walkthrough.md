# Presentation walkthrough

A script for presenting RouteLab in about 18 minutes: the Story (13 min), a live Sandbox run (3 min) and the Benchmark Lab (2 min). All numbers quoted below come from the bundled demo, a 20-employee Marrakech scenario with GA and SA runs at seed 42 and the same evaluation budget. If you regenerate the data, the app shows the new numbers and the script's figures may change slightly. Read them off the screen.

## Before you start

1. Start the backend (`uvicorn routelab.api.app:app --port 8000`) and the frontend (`npm run dev`), or run `docker compose up`. The Story also works with the frontend alone.
2. The app opens on **Home**. Pick a story: *Genetic Algorithm*, *Simulated Annealing*, *GA vs Simulated Annealing* or *The full story* (the script below follows the full story; links like `#story/sa` open a track directly). Press **Esc** in a story to return Home.
3. Press **P** for presentation mode, which hides the header. Press **F** for full screen. The **16:9** button frames the stage for a projector.
4. Optional: press **N** for browser narration of the captions.

| Key | Action |
|---|---|
| Space | play / pause the current chapter |
| → / ← | next / previous beat |
| Shift + → / ← | next / previous chapter |
| 1 … 9, 0 | jump to chapter 1 … 9, 10 (chapters 11–13: Shift + → or the chapter menu) |
| Home | back to the beginning |
| P / F / N | presentation mode / full screen / narration |

Beats advance automatically while playing. Pause with Space whenever you want to talk over a frame.

## Story mode

**1. Every morning, a bus leaves.** The map draws Marrakech's real drivable streets. Then the depot, the company and 20 employees appear on real streets. *Say:* "One bus, twenty colleagues, one destination. Which order should it collect them in?" The names are fictional; the streets are OpenStreetMap data.

**2. A very inefficient morning.** A random but valid order. The bus drives the real one-way network, not straight lines. The total is about 65.6 km, and the yellow streets are driven more than once, about 21.8 km of them. *Point out* the difference between re-driving a street and re-visiting an employee: the route is valid, it is just wasteful.

**3. Too many possibilities.** Drag the slider and watch n! explode. *Say:* "Twenty employees give 2.4 × 10¹⁸ orders." Use the speed selector to show that even a billion routes per second leaves this hopeless. The small print uses the backend's *measured* evaluation rate for scale.

**4. What if routes could evolve?** A population of 100 random routes. Hover a gene in a chromosome strip to highlight that employee on the map. *Key idea:* a chromosome is just the pickup order, and fitness is simply "shorter is better".

**5. Survival of the shorter routes.** A real tournament from the recorded run: three routes are drawn and the shortest wins. *Stress* that weaker routes sometimes win, which keeps diversity.

**6. Two parents, two children.** Order crossover, replayed from the backend's trace. Child 1 keeps a block from Parent 1 (blue), then fills the gaps in Parent 2's order (orange), skipping employees it already has. Pause on a "skip" step. Then use the sliders to choose your own cut points: the backend recomputes the crossover live. *Takeaway:* every child is always a valid route.

**7. A little randomness.** Swap, inversion and insertion, shown on the map in purple, with the distance before and after. The recorded example here makes the route slightly *worse*. Say so: mutation is blind, and its job is exploration.

**8. Generation after generation.** The recorded run replays generation by generation:
- The map shows the best route so far.
- The chart shows the best, the mean and the 10th–90th percentile band.
- The histogram shows the whole population.

The scrubber at the top lets you go back to any generation. *Watch* the best drop from about 54.6 km to 30.48 km, a 44% improvement, and diversity collapse as the population converges. The summary panel says honestly that convergence may be a local optimum.

**9. One route, slowly cooling.** Simulated Annealing keeps *one* route instead of a population. It starts from the same random route as Chapter 2 (65.63 km). Click through the tabs: *swap* exchanges two employees, *inversion* reverses a stretch (every reversed leg changes cost on a one-way network), *insertion* moves one employee. Each tab shows a real neighbour and its Δ. *Say:* "A neighbour is a small change of the order."

**10. Better? Keep it. Worse? Maybe.** The Metropolis rule, on recorded moves:
- a shorter neighbour is always kept (✓ green);
- a longer one passes with probability e^(−Δ/T): here the dice said yes, and the route got worse on purpose (↑);
- another one is rejected (✗ muted red).

Then drag the temperature slider and watch the acceptance curve flatten (hot) or collapse (cold). T is measured in metres, like Δ. The scatter shows every recorded worsening move of the run: as the temperature drops, only smaller detours get through. *Finish* on the calibration card: T₀ = 10,601 m was chosen so that a typical worsening move (2,365 m) passes 80% of the time at the start; those 100 sample moves count against the budget.

**11. Annealing in action.** The recorded run replays level by level (245 levels, geometric cooling fitted to the budget, from 10,601 m down to 10.6 m). The dashed route is the *current* one, coloured by temperature; the solid green route is the best so far. On the chart the current route jumps up and down while hot and settles as it cools; the best line never gets worse. *Stress:* 3,129 uphill moves were accepted, and they are why SA can escape local optima.

**12. The final race.** Three buses at the same speed: the random order, the GA's best and SA's best. In this recorded run both algorithms reached exactly the same route length, 30.48 km, 53.6% shorter than the random order. *Then* say the caption out loud: one race is one seed.

**13. Evolution or annealing?** Ten seeds, the same budget (25,000 evaluations), the same starting route per seed. Walk through:
- **Quality dot plot.** Every dot is a real run. On 20 employees SA's mean is 30.76 km, the GA's 31.29 km.
- **Convergence and runtime.** SA runs about 1.5–1.7× faster for the same number of evaluations.
- **Head to head.** On 20 employees SA wins 5 seeds, the GA 2, with 3 ties, and the Wilcoxon p = 0.078: *not* significant, call it a tie. On 35 employees SA wins 8 of 10 seeds (p = 0.037, A12 = 0.81, a large effect): there, SA is significantly better. On 8 employees both find the exact optimum (SA 10/10, GA 9/10).
- **SA settings.** The move matters as much as the algorithm: SA with swap moves averages 34–35 km, with inversion or mixed moves about 30.7 km.

*Conclusion slide:* neither algorithm is magic. The GA spreads its budget over a population and recombines good pieces; SA spends it on one route and uses temperature to trade exploration for exploitation. At this budget, on these instances, the measurements are the answer, with their uncertainty. Always benchmark, with several seeds and a statistical test.

## Sandbox (live)

1. Switch to **Sandbox** and choose *Load preset… → Marrakech · 20 employees*, or click **+10 on roads** to add random points on drivable streets.
2. Drag an employee somewhere else, or use the Employee tool to add one. Points farther than 400 m from a drivable road are rejected with a clear message.
3. Choose **Genetic Algorithm** or **Simulated Annealing** (move, moves per temperature, seed; advanced: cooling, T₀ or p₀, T_min ratio, stagnation). Press **Optimize**:
   - The backend prepares the road-distance matrix, cached if this set of points was seen before. The panel shows the matrix size and asymmetry.
   - The convergence chart updates live over the WebSocket.
   - The map redraws the route each time the best improves. With SA, the panel also shows the temperature, the acceptance rate and the calibration.
4. When it finishes, drag **Replay generation** (GA) or **Replay temperature level** (SA, best or current route) to show earlier routes, then play the bus (follow or overview camera, speed control). Export JSON or CSV for the record.
5. *Reproducibility:* the same seed and settings give the identical run.

## Benchmark Lab

1. Start on the **Convergence race** tab. Mean best-so-far of the GA and SA is plotted against the number of evaluations.
2. Open **Solution quality** and **Runtime**. Quality and speed are separate questions on separate charts.
3. Open **Head to head**, pick *marrakech-large*: per-seed differences, wins, the Wilcoxon p and A12. Then **Problem size** (gaps against the exact optimum up to the dashed line) and **SA settings** (neighbour move × cooling schedule).
4. Open **Scientific tables** for every number, including all individual runs.
5. Optionally, launch a small new benchmark from the left panel, for example the 8-employee preset with 5 seeds. It runs in the background and can be cancelled.

## Questions you may get

- **Why are A→B and B→A different?** One-way streets. The road matrix is about 96% asymmetric, and every operator and SA move delta handle that correctly.
- **Is the animation the algorithm running?** The animation is a *replay* of recorded data, with its own clock. Algorithm speed and animation speed are deliberately decoupled. The Sandbox shows the live run.
- **Is the comparison fair?** Same matrix, same objective, same evaluation budget (SA's calibration samples included), same seeds and the same starting route per seed. Held-Karp is used only to measure gaps to the optimum.
- **Where do the numbers come from?** From `backend/scripts/build_demo.py`, which writes `docs/benchmarks.md` together with the machine it ran on.
