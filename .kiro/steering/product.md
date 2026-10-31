---
inclusion: always
---

# Product steering — SimTJ City

**SimTJ City** (Simulator of Traffic Jam — City version) is a traffic
intervention sandbox over real Tijuana street geometry. A user plans street
changes on a 2D map, saves them as an immutable scenario version, runs a SUMO
microsimulation, watches the result in 3D, and compares candidates against a
baseline.

It explores *potential* effects of interventions. It does not predict or certify
outcomes.

## Primary user flow

1. Select a bounded study area and load its OSM-derived network.
2. Edit the network in MapLibre 2D: street direction, traffic-signal timing,
   public transit routes/stops/headway.
3. Save the edits as a patch set in an immutable scenario version, tied to an
   exact network revision.
4. Run SUMO; watch authenticated progress.
5. Replay trajectories in 3D (MapLibre extrusions + Three.js vehicles).
6. Compare runs, optionally with AI proposal and AI evaluation assistance.

## MVP scope

**In scope**

- Street direction change and reversal.
- Traffic-signal phase timing.
- Public transit route, stop and headway editing — functional, not a UI placeholder.
- Baseline-versus-candidate comparison over completed, comparable runs.
- Proposal AI (suggests patches) and evaluation AI (interprets measured results).

**Out of scope for MVP**

- Any claim of covering all of Tijuana.
- Measured/observed demand data. Baseline demand is synthetic.
- Causal or predictive claims about real-world congestion.
- Cross-project spatial search, multi-user live co-editing, mobile layouts.

## Truthfulness rules

These are product requirements, not just engineering hygiene. Every one of them
is a user-visible promise.

1. **Synthetic is labeled synthetic.** Demand is synthetic until measured data is
   obtained and documented. Never present it as observed city conditions.
2. **Simulated is labeled simulated.** Simulation output is never presented as
   observed congestion.
3. **LIVE vs REPLAY is always visible** in 3D mode.
4. **AI suggestions require human approval** plus mechanical validation before
   they become a scenario version.
5. **AI evaluation cites computed metrics** from result manifests. The narrative
   never substitutes for the numbers.
6. **Incomparable runs are disclosed, not compared.** Mismatched network, demand,
   seed, duration or engine version blocks a causal claim.
7. **No fabricated success.** A failed or incomplete run is shown as failed.

## Data and privacy

All project data is private to its project unless explicitly shared. Upstream OSM
originals are immutable and attributed; edits live in overlay patch sets and never
modify source data.

## Experience principles

- SimCity-inspired and accessible, but operational and data-driven — a planning
  tool, not a toy.
- The user should always be able to answer "where did this number come from?"
  Provenance is reachable from any displayed result.
- Destructive-feeling actions are cheap: scenario versions branch, nothing
  overwrites.
- Keyboard and screen-reader access to essential select/edit/save paths is a P0
  requirement, not a polish item.

## Open product decisions

Flagged rather than silently resolved. Pin these down before the geospatial and
comparison work starts, because they change the scope of both.

- **Study-area selection model.** `docs/ARCHITECTURE_V2.md` and
  `docs/ARCHITECTURE.md` describe a user-drawn polygon with size caps;
  `docs/REPOSITORY_AGENT_PLAYBOOK.md` and the Week-1 roadmap say a seeded Zona Río
  fixture. Decide: arbitrary bounded polygon, or fixed curated area for MVP with
  user-selectable sub-portions?
- **Comparison metric set.** Partially implied, never fixed.
  `docs/CONTRACT_EXAMPLES.md` uses `meanTravelTimeSeconds` as a finding and
  `reduce_waiting_time` as a planning goal, so travel time and waiting time are
  in. Remaining candidates from SUMO output: total delay, queue length,
  throughput, stop count, transit ridership. The evaluation agent's contract
  cannot be finalized until the list is closed.
- **Identity provider.** Docs say "Cognito or equivalent." Pick one.
