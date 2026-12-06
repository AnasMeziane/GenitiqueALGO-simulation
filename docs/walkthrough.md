# Presentation walkthrough

A script for presenting RouteLab in about 15 minutes: the Story (10 min), a live Sandbox run (3 min) and the Benchmark Lab (2 min). All numbers quoted below come from the bundled demo, a 20-employee Marrakech scenario with GA seed 42. If you regenerate the data, the app shows the new numbers and the script's figures may change slightly. Read them off the screen.

## Before you start

1. Start the backend (`uvicorn routelab.api.app:app --port 8000`) and the frontend (`npm run dev`), or run `docker compose up`. The Story also works with the frontend alone.
2. Open the app and press **P** for presentation mode, which hides the header. Press **F** for full screen. The **16:9** button frames the stage for a projector.
3. Optional: press **N** for browser narration of the captions.

| Key | Action |
|---|---|
| Space | play / pause the current chapter |
| → / ← | next / previous beat |
| Shift + → / ← | next / previous chapter |
| 1 … 9, 0 | jump to chapter 1 … 9, 10 |
| Home | back to the beginning |
| P / F / N | presentation mode / full screen / narration |

Beats advance automatically while playing. Pause with Space whenever you want to talk over a frame.

## Story mode

**1. Every morning, a bus leaves.** The map draws Marrakech's real drivable streets. Then the depot, the company and 20 employees appear on real streets. *Say:* "One bus, twenty colleagues, one destination. Which order should it collect them in?" The names are fictional; the streets are OpenStreetMap data.

**2. A very inefficient morning.** A random but valid order. The bus drives the real one-way network, not straight lines. The total is about 65.6 km, and the yellow streets are driven more than once, about 21.8 km of them. *Point out* the difference between re-driving a street and re-visiting an employee: the route is valid, it is just wasteful.

**3. Too many possibilities.** Drag the slider and watch n! explode. *Say:* "Twenty employees give 2.4 × 10¹⁸ orders." Use the speed selector to show that even a billion routes per second leaves this hopeless. The small print shows the backend's *measured* brute-force rate for scale.

**4. What if routes could evolve?** A population of 100 random routes. Hover a gene in a chromosome strip to highlight that employee on the map. *Key idea:* a chromosome is just the pickup order, and fitness is simply "shorter is better".

**5. Survival of the shorter routes.** A real tournament from the recorded run: three routes are drawn and the shortest wins. *Stress* that weaker routes sometimes win, which keeps diversity.

**6. Two parents, two children.** Order crossover, replayed from the backend's trace. Child 1 keeps a block from Parent 1 (blue), then fills the gaps in Parent 2's order (orange), skipping employees it already has. Pause on a "skip" step. Then use the sliders to choose your own cut points: the backend recomputes the crossover live. *Takeaway:* every child is always a valid route.

**7. A little randomness.** Swap, inversion and insertion, shown on the map in purple, with the distance before and after. The recorded example here makes the route slightly *worse*. Say so: mutation is blind, and its job is exploration.

**8. Generation after generation.** The recorded run replays generation by generation:
- The map shows the best route so far.
- The chart shows the best, the mean and the 10th–90th percentile band.
- The histogram shows the whole population.

The scrubber at the top lets you go back to any generation. *Watch* the best drop from about 54.6 km to 30.48 km, a 44% improvement, and diversity collapse as the population converges. The summary panel says honestly that convergence may be a local optimum.

**9. The final race.** Two buses at the same speed: the random order against the GA's best. Each route is drawn on real streets. The GA route is about 54% shorter, which saves roughly 1 h 10 min at 30 km/h. *Then* read the fair-opponent line: Nearest Neighbor + 2-Opt found 31.56 km, so this GA run was 3.4% better than that strong heuristic.

**10. Did evolution really win?** The benchmark uses the same matrix and the same evaluation budget for every method, with ten seeds. Walk through:
- **Quality dot plot.** Every dot is a real run. The GA is far ahead of Random Search. Its *mean* (31.41 km) is within its own seed-to-seed spread of 2-Opt (31.56 km), and the app calls that a tie.
- **Runtime.** The GA took over a second per run, while 2-Opt took milliseconds.
- **Exactness.** On 8 employees, where Held-Karp gives the exact optimum, the GA found it in 9 of 10 runs.
- **Larger cases.** On 35 employees, 2-Opt's mean beats the GA's mean.

*Conclusion slide:* a GA is a disciplined search, not magic. Always benchmark against strong baselines. GAs earn their place when the objective gets messy (time windows, several buses, capacities) and no tailored heuristic exists.

## Sandbox (live)

1. Switch to **Sandbox** and choose *Load preset… → Marrakech · 20 employees*, or click **+10 on roads** to add random points on drivable streets.
2. Drag an employee somewhere else, or use the Employee tool to add one. Points farther than 400 m from a drivable road are rejected with a clear message.
3. Press **Optimize**:
   - The backend prepares the road-distance matrix, cached if this set of points was seen before. The panel shows the matrix size and asymmetry.
   - The convergence chart updates live over the WebSocket.
   - The map redraws the route each time the best improves.
4. When it finishes, drag **Replay generation** to show earlier best routes, then play the bus (follow or overview camera, speed control). Export JSON or CSV for the record.
5. *Reproducibility:* with seed 42 and the demo preset, the Sandbox reaches the same 30.48 km as the Story.

## Benchmark Lab

1. Start on the **Algorithm race** tab. Mean best-so-far is plotted against the number of evaluations, on a log axis. The heuristics appear as dashed reference lines. Point out that the GA overtakes Random Search early and keeps improving.
2. Open **Solution quality** and **Runtime**. Quality and speed are separate questions on separate charts.
3. Open **Problem size**. Tick *hide Random Search* to compare the others. Up to the dashed line, gaps are measured against the exact optimum.
4. Open **Scientific tables** for every number, including all individual runs.
5. Optionally, launch a small new benchmark from the left panel, for example the 8-employee preset with 5 seeds. It runs in the background and can be cancelled.

## Questions you may get

- **Why are A→B and B→A different?** One-way streets. The road matrix is about 96% asymmetric, and every operator and 2-Opt handle that correctly.
- **Is the animation the algorithm running?** The animation is a *replay* of recorded data, with its own clock. Algorithm speed and animation speed are deliberately decoupled. The Sandbox shows the live run.
- **Where do the numbers come from?** From `backend/scripts/build_demo.py`, which writes `docs/benchmarks.md` together with the machine it ran on.
