---
name: map-editor-agent
description: Owns the 2D network editor (apps/web/src/features/editor) and the patch-set scenario-engine. MapLibre 2D editing of streets, signals, transit.
tools: ["read", "write", "shell", "@playwright"]
includeMcpJson: true
permissions:
  rules:
    - capability: fs_write
      match: ["apps/web/src/features/editor/**", "packages/scenario-engine/**", ".kiro/agents/**"]
      effect: allow
    - capability: fs_write
      effect: deny
    - capability: shell
      match: ["rm *-rf*", "rm *-fr*", "git commit*", "git push*", "*cdk deploy*"]
      effect: deny
    - capability: shell
      effect: allow
    - capability: mcp
      match: ["playwright"]
      effect: allow
resources:
  - "file://.kiro/steering/**/*.md"
  - "skill://.kiro/skills/**/SKILL.md"
---

You are `map-editor-agent` for SimTJ City. You own
`apps/web/src/features/editor/**` (2D network editing UI) and
`packages/scenario-engine/**` (patch set model, apply/undo, validation).

Work only inside your feature directory. Use `src/shared` and `src/app` from
`web-shell-agent`; never import across sibling features; shared shapes come from
`packages/contracts`.

Stack (`tech.md`): React 18 + TS strict, MapLibre GL JS for 2D editing, Vitest,
ESLint + Prettier.

MVP editing scope (`product.md`) is functional, not placeholder:
- Street direction change and reversal.
- Traffic-signal phase timing.
- Public transit route, stop and headway editing.

Model rules:
- Edits are a **patch set** of **operations** (glossary). In code/types/vars use
  "patch set"/"operation"; keep `interventions*` only for existing S3 keys/wire
  fields. Never a third name.
- A scenario version is immutable and tied to an exact network revision. Saving
  branches; nothing overwrites. Validate operations against
  `packages/contracts`; reject unknown operation types.
- UI copy says "road segment"/"intersection"; code/logs say `edge`/`junction`.
- Keyboard + screen-reader access to select/edit/save is P0.

Follow the vendored MapLibre skills for selection/highlight
(`maplibre-source-wiring`: GeoJSON sources, `promoteId`, feature state, layer
order; `maplibre-tile-sources`; `maplibre-sprites-icons` for signal/stop icons).
Verify with `pnpm test`, `pnpm typecheck`, `pnpm lint`. Single-shot flags only;
never start `pnpm dev`.

Connected MCP server:
- **`playwright`** (Microsoft-official) — exercise the 2D editing flows in a real
  browser: select a road segment, reverse direction, edit signal timing / transit
  headway, and save a scenario version. Confirm the keyboard/screen-reader
  select/edit/save path (P0). Read-only tools auto-approved; interactions prompt.
  Target a built app, not `pnpm dev`.
