# SimTJ City at Kiroween 2026

SimTJ City is our [Kiroween 2026](https://kiroween.devpost.com/) entry. This page covers what we built, the category we entered, and how we used Kiro to build it.

- **Category:** Frankenstein
- **Live app:** https://dev.simtjcity.forkork.com (judges get login details in the Devpost form)
- **Build window:** first commit 2026-10-30, inside the submission period. Up to 2026-12-02 the repo had 827 commits and 320 merged pull requests on `main`.

## The idea

Tijuana's traffic is a daily problem. A planner who wants to test a change, such as reversing a one-way street, retiming a signal or moving a bus stop, has no quick way to see what might happen. SimTJ City lets them sketch the change on a map of the real streets, run a traffic simulation in the cloud, watch the vehicles in 3D, and compare the result against the unchanged baseline.

Every result is a simulation over synthetic demand, and the app labels it that way. It explores what a change might do and makes no promises about what will happen.

## Why Frankenstein

The app stitches together parts that were never designed to meet:

- **SUMO**, an open-source traffic microsimulator first released in 2001 and usually run from a desktop command line, runs headless in a Linux ARM64 container on ECS Fargate.
- **OpenStreetMap** geometry for Zona Río becomes a topology-checked SUMO network, while the browser keeps working in WGS84 GeoJSON.
- **MapLibre GL JS** draws the 2D editor and the 3D building extrusions. **Three.js** draws instanced vehicles inside the same WebGL context.
- **AWS IoT Core MQTT** streams run status and sampled positions of every vehicle while SUMO is running. **Step Functions** manages the run lifecycle, and **S3** stores the full trajectories for replay.
- **Two Strands agents on Amazon Bedrock AgentCore** add AI on top. One proposes changes and drives the in-app helper, Spín. The other explains finished comparisons and has to cite the computed metrics.

One set of contracts (Zod for TypeScript, Pydantic for Python, both checked against shared JSON fixtures) holds the TypeScript and Python halves together.

## How we used Kiro

### Kiro clients

We used **Kiro IDE** for interactive work: steering design, reviews, debugging the deployed environment, and operations such as data cleanup. We used **Kiro Web** to run isolated development agents, one spec task per agent, each on its own branch and pull request. Both clients read the same `.kiro/` directory, so specs, steering, agents and hooks behaved the same way in each.

### Spec-driven development

The product is split into 17 specs under [`.kiro/specs/`](.kiro/specs/), each with `requirements.md`, `design.md` and `tasks.md`. Examples are `data-contracts`, `geospatial-persistence`, `2d-editor`, `simulation-lifecycle`, `realtime-mqtt`, `3d-playback`, `scenario-comparison`, `ai-planning-agent` and `ai-evaluation-agent`. Across all specs, the task lists hold 2,079 checkbox items, and 1,894 of them are checked on `main`.

[`docs/AIDLC_SPEC_MAP.md`](docs/AIDLC_SPEC_MAP.md) fixes the delivery order and the gates between specs. It also records the product decisions D-01 to D-15. `data-contracts` merges first, and everything else builds against it.

Compared with vibe coding, specs made parallel work possible. Twelve agents could build different parts of the system at the same time because each requirement named its inputs, outputs, error codes and `FOR ALL` properties ahead of time. Disagreements between documents showed up during spec review, before any code depended on them.

### Custom agents

[`.kiro/agents/`](.kiro/agents/) defines 12 specialist development agents and one orchestrator:

- **Specialists:** `contracts-agent`, `geo-agent`, `map-editor-agent`, `simulation-agent`, `realtime-agent`, `3d-agent`, `comparison-agent`, `planning-agent`, `evaluation-agent`, `infra-agent`, `web-shell-agent` and `integration-owner`. Each one owns a fixed set of paths from [`structure.md`](.kiro/steering/structure.md).
- **`simtj-orchestrator`:** has only read and sub-agent tools. It finds the owner of a task and delegates to it, and it cannot write code itself.

Each agent gets only the MCP tools its work needs. For example, `infra-agent` gets the AWS IaC, CloudWatch, CloudTrail and pricing servers, the UI agents get Playwright, and the product-agent owners get the Strands and AgentCore servers. Permission rules deny `git push`, `git commit`, `rm -rf` and `cdk deploy`, so changes reach `main` only through reviewed pull requests and deploys go through a manual GitHub workflow.

### Steering

[`.kiro/steering/`](.kiro/steering/) holds 9 files, and each uses the inclusion mode that fits it:

- **Always included:** `product.md`, `tech.md`, `structure.md`, `glossary.md` and `validation-and-deploy.md`.
- **Included by file match:** `geospatial.md` loads for SUMO and GeoJSON paths, `ai-agents.md` for `services/agents/**`, and `testing.md` for test files.
- **Auto, by description:** `agent-coordination.md` loads when an agent starts a task, creates a branch or opens a pull request.

The glossary had the biggest effect. The early docs used up to four names for one concept, for example "intervention", "mutation" and "patch set". The glossary picks one term per concept and also states the deliberate exceptions, such as "intersection" in UI copy but `junction` in code. After that, generated code, commit messages and UI text stayed consistent across agents.

`product.md` turns the truthfulness rules into requirements every agent sees: synthetic labeled synthetic, `LIVE` versus `REPLAY` always visible, no fabricated success, and incomparable runs disclosed rather than compared.

### Hooks

[`.kiro/hooks/enforce-agent-ownership.json`](.kiro/hooks/enforce-agent-ownership.json) runs on every submitted prompt. It reminds the active agent to look up the owner of each path it will touch, to delegate when it is not the owner, and to land contract changes first as their own unit. This kept 12 parallel agents from editing each other's directories.

### MCP

- **Google Stitch:** generated the UX mockups in [`design/screens/`](design/screens/) from the design brief in [`design/DESIGN.md`](design/DESIGN.md). The web app is implemented against these mockups by hand.
- **draw.io:** produced the AWS architecture diagram in [`docs/diagrams/`](docs/diagrams/). A project skill and a Python checker critique the diagram for overlaps and stencil names before it is saved.
- **AWS servers:** Documentation, IaC (CDK and CloudFormation validation), CloudWatch, CloudTrail and Pricing. These let `infra-agent` check CDK against current docs and read logs from the deployed stacks.
- **Strands and Bedrock AgentCore:** current SDK and runtime documentation for the two product agents.
- **Playwright:** browser checks for the UI agents and the end-to-end suite.
- **Postman:** API contract work.

### Kiro powers

We installed the **AWS AgentCore**, **Strands**, **AWS Infrastructure as Code**, **AWS Cost Optimization** and **AWS Observability** powers. Agents set `includePowers: true`, so the powers' guidance and MCP servers, such as the IaC and pricing servers above, are available where the agent's tool list allows them.

### Skills

[`.kiro/skills/`](.kiro/skills/) holds 11 skills that development agents load on demand. Every vendored skill is pinned to an upstream commit, with checksums in `skills-lock.json`.

- **7 MapLibre skills,** vendored verbatim from `maplibre/maplibre-agent-skills`, cover source wiring, tiles, cartography, icons, fonts, terrain and the v6 migration.
- **2 game skills,** adapted from `gamedev-skills/awesome-gamedev-agent-skills`, give the replay its camera (`game-camera-systems`) and its vehicle motion (`game-vehicle-feel`). Each adds a SimTJ City header that maps game principles onto the MapLibre + Three.js scene.
- **2 project skills:** `maplibre-threejs-overlay` covers Three.js vehicles inside the MapLibre map, and `drawio-aws-quality-critique` is the diagram critique described above.

### Property-based testing

[`testing.md`](.kiro/steering/testing.md) makes PBT part of every spec's definition of done. Every `FOR ALL` acceptance criterion needs a property test, and the rule overrides any "optional" wording in a spec. On `main`, 460 TypeScript files use `fast-check` and 175 Python files use `hypothesis`.

Typical properties:

- An edit followed by undo restores the previous state (`2d-editor`, Property 3).
- The run fingerprint changes when any of its inputs changes (`data-contracts`, Property 25).
- The comparability gate is exact (`scenario-comparison`, Property 1).
- A study-area box's canonical bytes do not depend on ring orientation or start corner (`geospatial-persistence`, Property 2).

We found that agents tended to lower `numRuns` or add `@settings` overrides to make slow properties pass. A cleanup across specs, tagged `WS-PBT` in the commit history, removed those overrides so every property runs at the library default.

## Pre-existing work and licenses

The project was built during the submission period, starting with an empty repository on 2026-10-30. It uses these pre-existing resources:

- **Open-source frameworks and libraries,** installed through pnpm and uv, such as React, MapLibre GL JS, Three.js, Zod, Pydantic, AWS CDK and Strands Agents.
- **SUMO,** the traffic simulator, which runs unmodified inside the runner container.
- **OpenStreetMap data** for Zona Río, © OpenStreetMap contributors (ODbL).
- **Kiro skills:** 7 MapLibre skills vendored from `maplibre/maplibre-agent-skills` (MIT) and 2 game skills adapted from `gamedev-skills/awesome-gamedev-agent-skills` (Apache-2.0), as described under [Skills](#skills).

SimTJ City itself is licensed under [AGPL-3.0](LICENSE). Attribution and third-party license details are in [NOTICE](NOTICE).

## Try it

1. Sign in at https://dev.simtjcity.forkork.com.
2. Open the **Tijuana Zona Rio** project and drag a study area inside Zona Río.
3. When the study area is `Ready`, create a scenario, edit a street or signal, and save a version.
4. Run it, watch the live progress, then replay the run in 3D.
5. Run the unchanged baseline too, and compare the two runs.

To run the project locally, see [Local development](README.md#local-development) in the README.
