---
inclusion: always
---

# Repository structure — SimTJ City

Canonical monorepo layout and path ownership. No application code exists yet, so
this file is the authority that prevents parallel agents from inventing divergent
layouts. Create directories exactly as named here.

## Layout

```
simtjcity/
├── apps/
│   └── web/                        React 18 + TS SPA (MapLibre 2D, Three.js 3D)
│       └── src/
│           ├── features/
│           │   ├── editor/         2D network editing      → map-editor-agent
│           │   ├── playback/       3D scene and replay     → 3d-agent
│           │   ├── realtime/       MQTT subscription UI    → realtime-agent
│           │   └── comparison/     baseline vs candidate UI, lineage → comparison-agent
│           ├── shared/             cross-feature UI, hooks, map setup → web-shell-agent
│           └── app/                routing, providers, auth, layout shell → web-shell-agent
├── packages/
│   ├── contracts/                  Zod + JSON Schema + Pydantic, cross-language fixtures
│   │   ├── src/                    TypeScript source of truth
│   │   ├── schema/                 generated JSON Schema (committed)
│   │   ├── python/                 generated/mirrored Pydantic models
│   │   └── fixtures/               shared cross-language JSON fixtures
│   ├── geospatial/                 GeoJSON validation, projection, topology checks
│   ├── scenario-engine/            patch set model, apply/undo, validation
│   ├── demand/                     synthetic demand revision builder (Python, sumolib)
│   └── playback/                   trajectory decoding, simulation clock, interpolation
├── services/
│   ├── api/                        Lambda handlers: projects, areas, scenarios, versions
│   ├── simulation/                 Lambda handlers: run lifecycle, manifest validation
│   ├── realtime/                   IoT Core topic authorization, event publishing
│   ├── comparison/                 Lambda: comparability gate, deterministic metric deltas
│   └── agents/
│       ├── planning/               Python Strands planning agent (AgentCore)
│       └── evaluation/             Python Strands evaluation agent (AgentCore)
├── containers/
│   └── sumo-runner/                SUMO Dockerfile + entrypoint, Linux ARM64
├── infrastructure/
│   └── cdk/                        AWS CDK v2 TypeScript app
│       ├── bin/                    app entry
│       └── lib/
│           ├── stacks/             one file per stack
│           └── constructs/         reusable constructs
├── tests/
│   └── e2e/                        integrated vertical-slice tests
├── fixtures/
│   └── zona-rio/                   small, license-cleared OSM + SUMO reference area
├── design/                         UX mockups and design brief (reference only)
│   ├── DESIGN.md                   design system brief uploaded to Stitch
│   └── screens/<slug>/             screenshot.png, screen.html, meta.json
├── docs/                           architecture and process documentation
├── scripts/                        repo-level dev and CI helper scripts
└── .kiro/
    ├── steering/                   product.md, tech.md, structure.md, agent-coordination.md
    ├── skills/                     vendored and project SKILL.md files (see skills/README.md)
    └── specs/<feature>/            requirements.md, design.md, tasks.md
```

## Path ownership

One owner per leaf path. Specs declare ownership in prose; this table is
authoritative when they disagree.

| Spec | Agent | Owned paths |
|---|---|---|
| `data-contracts` | `contracts-agent` | `packages/contracts/**` |
| `infrastructure-security` | `infra-agent` | `infrastructure/cdk/**`, `.github/**`, `scripts/**`, `docs/runbooks/**` |
| `geospatial-persistence` | `geo-agent` | `packages/geospatial/**`, `services/api/**`, `fixtures/**` |
| `2d-editor` | `map-editor-agent` | `apps/web/src/features/editor/**`, `packages/scenario-engine/**` |
| `simulation-lifecycle` | `simulation-agent` | `containers/sumo-runner/**`, `services/simulation/**` |
| `realtime-mqtt` | `realtime-agent` | `services/realtime/**`, `apps/web/src/features/realtime/**` |
| `3d-playback` | `3d-agent` | `apps/web/src/features/playback/**`, `packages/playback/**` |
| `ai-planning-agent` | `planning-agent` | `services/agents/planning/**` |
| `ai-evaluation-agent` | `evaluation-agent` | `services/agents/evaluation/**` |
| `repo-scaffold` | `infra-agent` | root workspace manifests (`package.json`, `pnpm-workspace.yaml`, `pyproject.toml`, `uv.lock`, `.nvmrc`, `tsconfig.base.json`, `eslint.config.js`, `.prettierrc`), plus root `pnpm-lock.yaml`, `.prettierignore`, `.gitignore`, `vitest.setup.ts`, `conftest.py` and `tsconfig.json`; `.npmrc` is reserved for future auth/registry settings and not created |
| `web-shell-auth` | `web-shell-agent` | `apps/web/src/app/**`, `apps/web/src/shared/**`, `apps/web/*` config files |
| `synthetic-demand` | `geo-agent` | `packages/demand/**` |
| `scenario-comparison` | `comparison-agent` | `services/comparison/**`, `apps/web/src/features/comparison/**` |
| `integrated-e2e` | `integration-owner` | `tests/e2e/**` |
| `spin-agent-delegation` | split per owner (cross-owner spec) | no paths of its own: each task lands in the owner's paths above, contracts first (`contracts-agent`), then `services/api/**` (`geo-agent`), `infrastructure/cdk/**` and `docs/runbooks/**` (`infra-agent`), the two product agents, then `apps/web` shell and features |
| — (design artifacts) | human-owned | `design/**` |

### Conflicts resolved here

The spec headers and the former agent playbook contained overlaps. These
are the resolutions; do not re-derive them from the specs:

1. **`apps/web` is claimed by several specs.** No agent owns `apps/web` as a whole.
   Each feature agent works only inside its own `src/features/<name>/` directory.
   `web-shell-agent` owns `src/shared/`, `src/app/` and root web config; those are
   still shared-file changes and follow the serialized-merge rule.
2. **`infrastructure/cdk` is claimed by both `infra-agent` and `simulation-agent`.**
   `infra-agent` owns it. The simulation agent owns the container image and
   handler code, and requests infrastructure changes through `infra-agent`.
3. **`containers/sumo-runner` appears in the playbook but in no spec header.**
   It belongs to `simulation-agent`.
4. **`tests/e2e` and `fixtures/` had no v2 owner.** `tests/e2e` goes to the
   integration owner; the seeded Zona Río fixture goes to `geo-agent`, which
   produces it, while other agents consume it read-only.
5. **Metric deltas have one producer.** `services/comparison` computes the
   comparability gate and numeric deltas. The comparison UI and the evaluation
   product agent both consume it; neither recomputes numbers.
6. **The spec delivery order and lite AI-DLC mapping** are in
   `docs/AIDLC_SPEC_MAP.md`.

### Shared files — serialized merge, never parallel

`packages/contracts/**`, `.kiro/steering/**`, `infrastructure/cdk/**`, root
workspace manifests, and `apps/web` shared/config paths. One open PR at a time;
contracts merge before dependents rebase.

## Naming conventions

- Directories and files: `kebab-case`. React components: `PascalCase.tsx`.
- TypeScript: `camelCase` values, `PascalCase` types. Python: `snake_case`,
  `PascalCase` for Pydantic models. Field names on the wire are `camelCase` in
  both languages — the Python side aliases, it does not rename the contract.
- Identifier prefixes follow `docs/DATA_MODEL.md`: `prj-`, `area-`, `scn-`,
  `net-`, `demand-`, `run-`, and `v000001` for scenario versions.
- Spec, agent, and branch names stay aligned: spec `2d-editor` → agent
  `map-editor-agent` → branch `feat/2d-editor-<task>`.

## Where things belong

- **Cross-package types:** import from `packages/contracts`. Never redeclare a
  shared shape locally, and never import across sibling features.
- **Bulk spatial, network, trajectory and result data:** S3 at runtime, under the
  key layout in `docs/DATA_MODEL.md`. Not in git, not in DynamoDB.
- **Committed fixtures:** small, sanitized, license-cleared, under a `fixtures/`
  directory. `.gitignore` blocks bulk OSM/SUMO artifacts by extension and
  re-allows only paths under `fixtures/`.
- **Tests:** colocated `*.test.ts` / `test_*.py` beside the unit under test;
  cross-service flows in `tests/e2e/`.
- **Architecture decisions:** the register in `docs/ARCHITECTURE_V2.md`.

The v1.1 path names `services/geodata` and `services/orchestration` are
obsolete. Use the tree above.
