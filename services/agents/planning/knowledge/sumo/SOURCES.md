# Sources

Pages were read on 2026-12-01. SUMO content in this folder is rephrased, not copied.

## Official SUMO documentation (https://sumo.dlr.de/docs/)

| Topic | Page | Used in |
|---|---|---|
| Overview, applications, features | https://sumo.dlr.de/docs/SUMO_at_a_Glance.html | 01 |
| Inputs, loading order, time period, step length, integration | https://sumo.dlr.de/docs/Simulation/Basic_Definition.html | 01 |
| Notation and data types | https://sumo.dlr.de/docs/Basics/Notation.html | 01 |
| Road network format, edges, lanes, junctions, connections, projection | https://sumo.dlr.de/docs/Networks/SUMO_Road_Networks.html | 02 |
| OpenStreetMap import, ids, traffic lights, junction joining | https://sumo.dlr.de/docs/Networks/Import/OpenStreetMap.html | 02 |
| Network building steps | https://sumo.dlr.de/docs/Developer/Network_Building_Process.html | 02 |
| Intersection model, internal links, right of way | https://sumo.dlr.de/docs/Simulation/Intersections.html | 02 |
| Vehicles, vehicle types, routes, flows, TAZ | https://sumo.dlr.de/docs/Definition_of_Vehicles,_Vehicle_Types,_and_Routes.html | 03 |
| Vehicle insertion and depart delay | https://sumo.dlr.de/docs/Simulation/VehicleInsertion.html | 03 |
| Routing and rerouting | https://sumo.dlr.de/docs/Simulation/Routing.html | 03 |
| Randomness, seed, reproducibility | https://sumo.dlr.de/docs/Simulation/Randomness.html | 01, 03 |
| Traffic lights, programs, states, generated defaults | https://sumo.dlr.de/docs/Simulation/Traffic_Lights.html | 04 |
| Public transport, bus stops, schedules | https://sumo.dlr.de/docs/Simulation/Public_Transport.html | 04 |
| Output overview, teleports, aggregated measures | https://sumo.dlr.de/docs/Simulation/Output/index.html | 05 |
| Trip information output | https://sumo.dlr.de/docs/Simulation/Output/TripInfo.html | 05 |
| Summary output | https://sumo.dlr.de/docs/Simulation/Output/Summary.html | 05 |
| Statistic output | https://sumo.dlr.de/docs/Simulation/Output/StatisticOutput.html | 05 |
| FCD output | https://sumo.dlr.de/docs/Simulation/Output/FCDOutput.html | 05 |
| Lane and edge based measures (`edgeData`) | https://sumo.dlr.de/docs/Simulation/Output/Lane-_or_Edge-based_Traffic_Measures.html | 05 |
| Collisions and safety | https://sumo.dlr.de/docs/Simulation/Safety.html | 05 |
| TraCI from Python | https://sumo.dlr.de/docs/TraCI/Interfacing_TraCI_from_Python.html | 01 |
| Libsumo | https://sumo.dlr.de/docs/Libsumo.html | 01 |

## SimTJ City repository (branch `main` at time of writing)

| File | Used in |
|---|---|
| `README.md` | 01, 06 |
| `docs/ARCHITECTURE_V2.md` | 05, 06 |
| `docs/DATA_MODEL.md` | 03, 05, 06 |
| `.kiro/steering/glossary.md`, `product.md`, `geospatial.md`, `ai-agents.md` | 00, 02, 06, 07 |
| `.kiro/specs/scenario-setup-ux/requirements.md`, `design.md` | 00, 06 |
| `.kiro/specs/synthetic-demand/requirements.md` | 03, 06 |
| `design/README.md` (run launch brief) | 06 |
| `services/agents/planning/src/simtj_planning_agent/helper/prompts/helper-system.v1.md`, `helper/glossary.py` | 00, 06, 07 |
| `containers/sumo-runner/README.md`, `src/simtj_runner/{metrics,sumocfg,edge_metrics,pipeline,engine}.py` | 01, 03, 05 |
| `apps/web/src/features/editor/i18n/{en-US,es-MX}.json`, `apps/web/src/shared/i18n/{en-US,es-MX}.json` | 00, 06 (UI wording) |
| `uv.lock` (`eclipse-sumo` 1.28.0) | 01, 00 |
