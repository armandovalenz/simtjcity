# Five-week delivery plan and kill criteria

## Day 0: foundations
Create repo, license, locked scope, engineering baseline, CI, contract fixtures; verify actual Kiro Web account access and GitHub authorization manually. Collect a small legally sourced OSM area and SUMO test network.

## Week 1: the vertical spine
Functional MapLibre view, polygon selection, S3/DynamoDB metadata APIs, fixed study-area import, baseline graph and deterministic demand fixture. Proof: saved project reloads and retains its network revision.

## Week 2: road interventions + first SUMO run
Direction reversal and signal timing edit, immutable version, SUMO road graph validation, first local and Fargate run. Proof: reproducible metrics and explicit failure for bad changes. Public transit editing (stops and frequency) gets basic implementation with constrained routes, not a purely UI placeholder.

## Week 3: realtime and 3D
Step Functions lifecycle, IoT progress events, S3 trajectory chunks, MapLibre extrusions, Three.js playback with controls. Proof: user watches real SUMO output with LIVE/REPLAY correctly labeled.

## Week 4: AI agents and compare
Strands on AgentCore proposal tools, patch approval flow, analysis grounded in measured run deltas, lineage UI, side-by-side comparison. Proof: proposal to new scenario to rerun to evidence-backed comparison.

## Week 5: stabilization and showcase
Security pass, usability fixes, cost guards, performance measurements, reproducible fixtures, README, Kiro contribution evidence and short demo. Stop implementing unrelated features.

## Go/no-go checkpoints
- End Week 1: cannot load/save real study area? Reduce dynamic import to preprepared bounded Zona Río fixture, keep user-selectable constrained portions.
- End Week 2: no real SUMO outcome? Prioritize simulation correctness and baseline-vs-patch over 3D polish.
- End Week 3: MQTT/3D instability? Retain authenticated progress and deterministic S3 replay; never claim full real-time per-vehicle rendering.
- End Week 4: AgentCore latency too high? Keep two product agents but prefetch/stream response with accurate wait UI; don't change runtime without decision.

## MVP exit test
Select area -> save baseline -> edit signal or direction -> validate -> launch Step Functions -> ECS SUMO -> authenticated MQTT progress -> verified S3 results -> view 3D trajectories -> compare two completed runs through Strands AgentCore. Same seeds, demand, window, engine build and network unless specifically comparing network patch; declare differences. Document measured latency, FPS and cost rather than promises.
