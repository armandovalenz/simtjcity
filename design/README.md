# Design artifacts

UX mockups for SimTJ City, generated with [Google Stitch](https://stitch.withgoogle.com/)
through its MCP server and committed here as reviewable artifacts.

## Status

Five screens retrieved on 2026-10-31 into `screens/` (01, 02, 03, 05, 06). Reviewed against the requirements in `screens/REVIEW.md`. Earlier note:
but tool calls are rejected pending a valid credential — see
[Connection](#connection) below.

## Layout

```
design/
├── DESIGN.md              design system brief uploaded to Stitch
├── README.md              this file
├── screens/               generated mockups, one directory per screen
│   └── <slug>/
│       ├── screenshot.png Stitch screenshot
│       ├── screen.html    Stitch HTML export
│       └── meta.json      projectId, screenId, prompt, designSystem, date
└── design-system.json     resolved Stitch design system tokens
```

Mockups are **reference artifacts, not source**. They are not imported or built
by the web app. `apps/web` implements against them by hand; nothing in
`design/` is a build input.

## Screens to generate

One per step of the product flow in `.kiro/steering/product.md`. All `DESKTOP`.

| Slug | Screen | Must show |
|---|---|---|
| `study-area-select` | Project list and study area selection | Bounded polygon draw over a Tijuana map, size caps, import validation state |
| `editor-2d` | 2D network editor — the core screen | Direction, signal timing and transit editing; patch set inspector; validation panel naming affected IDs; branch/save as immutable version |
| `run-launch` | Run configuration and launch | Seed, duration, demand revision, comparability note, synthetic-demand disclosure |
| `run-progress` | Live run progress | Run lifecycle stages, `LIVE` badge, authenticated-progress framing |
| `playback-3d` | 3D replay | Extruded buildings, vehicles, playback controls with simulation clock, congestion legend with second non-color cue, `REPLAY` badge |
| `compare-runs` | Baseline versus candidate | Metric deltas with units, regressions as prominent as improvements, comparability disclosure, provenance per number |
| `ai-proposal` | Planning agent proposal review | Candidate patch sets, stated assumptions, `validated: false` state, explicit human approval gate, no predicted numbers |

Generation order matters: generate `editor-2d` first so Stitch derives the
design system from the densest screen, then pass that `designSystem` id to the
rest for visual consistency.

## Connection

The `stitch` MCP server is configured in the **user-level** config at
`~/.kiro/settings/mcp.json`, not in this repo, because the credential must not
be committed. Verified working: `url` is `https://stitch.googleapis.com/mcp` and
the auth header is `X-Goog-Api-Key`, matching `@google/stitch-sdk` v0.3.5.

To refresh the credential: Stitch → profile icon → **Stitch Settings** → **API
Keys** → **Create Key**, then replace the `X-Goog-Api-Key` value. Kiro
hot-reloads the config on save. Stitch MCP is free of charge.

## Rules

- Mockups are **proposals**, not decisions. A screen here does not override
  `product.md` or a spec requirement; where they conflict, the spec wins.
- Record the prompt in `meta.json`. An artifact nobody can regenerate is not
  reviewable.
- Generated UI copy is placeholder until reviewed. In particular it must never
  present synthetic demand or simulated output as observed city data.
- Keep screenshots reasonably sized and commit no credentials or private data.
