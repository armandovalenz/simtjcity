> **Historical v1.1 reference.** Follow `ARCHITECTURE_V2.md`, `REPOSITORY_AGENT_PLAYBOOK.md` and `DELIVERY_ROADMAP.md` when they differ.

# Implementation plan — thin vertical slices

1. **Contract-first (Day 1):** API + JSON schema, DynamoDB keys, S3 namespace, fixture for one Zona Río intersection.
2. **Area and Scenario persistence:** draw polygon, validate, import bounded network, store immutable GeoJSON/OSM/SUMO in S3; DynamoDB study areas and versions; reload.
3. **Editable 2D:** road direction reversal, signal phases, *public transit route/stops/headway* (constrained MVP), version create and validation.
4. **Simulation core:** deterministic baseline vs candidate SUMO run using same demand, ECS Fargate ARM64, `ecs:runTask.sync` Step Functions, result manifests.
5. **Live status + playback:** AWS IoT Core MQTT over WSS with per-run auth, progress/state plus sampled movement; trajectories via S3 chunks; Three.js 3D vehicles and MapLibre extruded buildings.
6. **AI proposals:** Strands/AgentCore Planning Agent, structured proposal and human approval, no unvalidated writes.
7. **AI evaluation:** Strands/AgentCore Evaluation Agent, evidence-linked comparisons from completed compatible runs, explicit regressions and limitations.
8. **Polish & submission:** smoke tests, Kiro process evidence, user-friendly demo, repo documentation, secure public release.

Do not allow nonessential features to block integrated flow. Never substitute fabricated simulation metrics for actual SUMO output.
