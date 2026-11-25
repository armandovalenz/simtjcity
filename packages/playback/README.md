# @simtj/playback

Pure TypeScript core of SimTJ City 3D playback. No DOM, WebGL, network, timer or wall
clock: time and I/O are injected by the feature in `apps/web/src/features/playback`.

## Modules

| Module                                | Purpose                                                                                |
| ------------------------------------- | -------------------------------------------------------------------------------------- |
| `constants`                           | Speeds, tick rate, cache and camera constants (A-06 values are hypotheses)             |
| `decoder`                             | Chunk_Decoder: heading pre-pass, `TrajectoryChunk` contract check, typed-array columns |
| `clock`                               | Simulation_Clock on integer microsecond ticks, `frameDeltaTicks`, Repeat (`setLoop`)   |
| `track-window`                        | Merges contiguous chunks so boundary-crossing vehicles keep their frames               |
| `interpolator`                        | Linear position, shortest-arc heading, exact frame reproduction                        |
| `height`                              | Height_Placement: terrain exaggeration applied once, last-height memory                |
| `grouper`, `vehicle-meshes`           | Partition by rendered type; renderer-free mesh specs, Generic_Mesh                     |
| `chunk-plan`                          | Which chunks to hold for the playhead, which to evict                                  |
| `congestion-ramp`                     | Four discrete traffic levels for the Congestion_Layer (P1; breakpoints 2, 10, 25 % on whole-run `occupancyPercent`, requirements A-18, Requirement 28) |
| `icon-class`                          | Replay 2D icon classes (no motorcycle), `iconClassFor`, `legendEntries`                |
| `replay-frame`                        | `buildReplayFeatures`: one point feature per vehicle state                             |
| `view-switch`                         | `switchViewMode`: changes only the 2D/3D mode                                          |
| `view-model`                          | `derivePlaybackView`: the role-based view model                                        |
| `live-feed`                           | Pure fold of the three bus inputs for LIVE telemetry                                   |
| `camera`, `detail`, `scene-summary`   | Entry camera, reduced vehicle count, summary panel model                               |
| `testing` (`@simtj/playback/testing`) | fast-check arbitraries                                                                 |

## Purity rule

`eslint.config.js` forbids, in `src/**` (tests and `src/testing/**` excepted), imports of
`maplibre-gl`, `three`, `react`, `react-dom`, `@simtj/web/**` and `node:*`, and the globals
`window`, `document`, `navigator`, `performance`, `requestAnimationFrame`, `fetch`,
`setTimeout`, `setInterval` and `Date`. `src/purity-lint.test.ts` proves the rules fire on
the fixtures in `eslint-fixtures/`.

## Commands

```bash
pnpm --filter @simtj/playback test
pnpm --filter @simtj/playback typecheck
pnpm --filter @simtj/playback lint
pnpm --filter @simtj/playback build
```

Property tests use the repo's central budget (100 runs, CI seed) from the root
`vitest.setup.ts`; no test passes `numRuns` or `seed`.

`src/contract-prerequisites.test.ts` fails by design while `@simtj/contracts/testing`
lacks `bboxWgs84Arbitrary` (requested from `contracts-agent`).
