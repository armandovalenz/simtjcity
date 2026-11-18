# 2d-editor performance (Requirement 14)

Targets are hypotheses until a production-build measurement sits beside them (14.3). The rows
below were measured in test environments only; none of them is the production-build, 20-run
median and p95 that Requirement 14.1 asks for. That human-run measurement is still open.

## Targets

| Target                          | Measurement                                                | Value                              | Status     |
| ------------------------------- | ---------------------------------------------------------- | ---------------------------------- | ---------- |
| First overlay render ≤ 1,500 ms | Network artifacts received to first Network_Overlay render | not measured in a production build | hypothesis |
| Selection ≤ 100 ms              | Map click to highlighted selection                         | not measured in a production build | hypothesis |
| Validation ≤ 300 ms             | `validatePatchSet` on a 200-operation patch set            | not measured in a production build | hypothesis |
| Box size update ≤ 100 ms (18.9) | Box_Draft change to Box_Validator result                   | not measured in a production build | hypothesis |

## Measured (test environments)

Marks are logged through `editorLog` as `editor.perf.*` with `durationMs` only (see
`session/perf.ts`). The browser rows come from `perf.browser.test.tsx` (three runs each, the
values are the three observations); the validator row comes from the scenario-engine benchmark.

| Measurement                                                     | Value                                            | Date       | Browser                                          | Hardware                      | Commit SHA                         | Feature counts                             | Environment                                                                                                |
| --------------------------------------------------------------- | ------------------------------------------------ | ---------- | ------------------------------------------------ | ----------------------------- | ---------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Zod parse of `roads.geojson`                                    | 18.2, 19.2, 17.6 ms                              | 2026-11-09 | Chromium headless shell 1252 (Playwright 1.64.1) | Apple M5, 16 GB, macOS 26.6.2 | d28c39e + uncommitted working tree | 4,466 roads features (Zona Río reference)  | Vitest browser mode, dev build, SwiftShader WebGL2                                                         |
| Zod parse of `feature-index.json`                               | 9.8, 9.5, 9.8 ms                                 | 2026-11-09 | Chromium headless shell 1252 (Playwright 1.64.1) | Apple M5, 16 GB, macOS 26.6.2 | d28c39e + uncommitted working tree | 4,466 roads features (Zona Río reference)  | Vitest browser mode, dev build, SwiftShader WebGL2                                                         |
| Artifacts in state to first overlay render                      | 802.9, 740.6, 714.1 ms                           | 2026-11-09 | Chromium headless shell 1252 (Playwright 1.64.1) | Apple M5, 16 GB, macOS 26.6.2 | d28c39e + uncommitted working tree | 4,466 roads features (Zona Río reference)  | Vitest browser mode, dev build, SwiftShader WebGL2; includes the wait for the map style                    |
| Map click to highlighted selection                              | 5.3, 5.4, 5.5 ms                                 | 2026-11-09 | Chromium headless shell 1252 (Playwright 1.64.1) | Apple M5, 16 GB, macOS 26.6.2 | d28c39e + uncommitted working tree | 4,466 roads features (Zona Río reference)  | Vitest browser mode, dev build, SwiftShader WebGL2; lookup to feature state, not to the next painted frame |
| Edit transition (`applyEdit` + `validatePatchSet`), 1 operation | 4.6, 4.3, 3.7 ms                                 | 2026-11-09 | Chromium headless shell 1252 (Playwright 1.64.1) | Apple M5, 16 GB, macOS 26.6.2 | d28c39e + uncommitted working tree | 4,466 roads features (Zona Río reference)  | Vitest browser mode, dev build                                                                             |
| `validatePatchSet`, 200 operations, 20 runs                     | median 3.31 ms, p95 6.23 ms                      | 2026-11-09 | Node 24 (no browser)                             | Apple M5, 16 GB, macOS 26.6.2 | d28c39e + uncommitted working tree | Zona Río reference network, 200 operations | `packages/scenario-engine/src/validate.bench.test.ts`                                                      |
| Box update (Box_Validator), per key press                       | 0.2, 0.2, 0.2 / 0.1, 0.3, 0.1 / 0.1, 0.2, 0.1 ms | 2026-11-09 | Chromium headless shell 1252 (Playwright 1.64.1) | Apple M5, 16 GB, macOS 26.6.2 | d28c39e + uncommitted working tree | one box over the Zona Río Fixture_Boundary | Vitest browser mode, dev build                                                                             |
| Demand transition (`validateDemandDraft`), 2 OD cells           | 0.2, 0.2, 0.2 ms                                 | 2026-11-09 | Chromium headless shell 1252 (Playwright 1.64.1) | Apple M5, 16 GB, macOS 26.6.2 | d28c39e + uncommitted working tree | 2 zones, 2 OD cells (editor test network)  | Vitest browser mode, dev build                                                                             |
| Zod parse of `network-geometry.json` (Requirement 26) | 3.5, 3.2, 3.3 ms | 2026-11-18 | Chromium headless shell 1252 (Playwright 1.64.1) | Apple M5, 16 GB, macOS 26.6.2 | 1f226ca + uncommitted working tree | 390 lanes, 621 connections, 97 junctions, 176 edges (geo-agent producer sample, `net-local`, 467 KB) | Vitest browser mode, dev build, SwiftShader WebGL2; `network-geometry.browser.test.tsx`, three runs |
| Artifacts in state to first overlay render, with lanes, connections and junction shapes | 99.5, 109.6, 107.9 ms | 2026-11-18 | Chromium headless shell 1252 (Playwright 1.64.1) | Apple M5, 16 GB, macOS 26.6.2 | 1f226ca + uncommitted working tree | 390 lanes, 621 connections, 97 junctions, 176 edges (geo-agent producer sample, `net-local`, 467 KB) | Same test; includes the wait for the map style; roads of the same `net-local` revision (not the Zona Río reference) |
| Render start to lanes drawn at zoom 18 (queryRenderedFeatures finds lanes) | 832, 847, 843 ms | 2026-11-18 | Chromium headless shell 1252 (Playwright 1.64.1) | Apple M5, 16 GB, macOS 26.6.2 | 1f226ca + uncommitted working tree | 390 lanes, 621 connections, 97 junctions, 176 edges (geo-agent producer sample, `net-local`, 467 KB) | Same test; includes map style load, WebGL setup and tile-less GeoJSON worker; a poll for the first lane, so an upper bound |
| Map click on an intersection to highlighted selection, with lanes drawn | 4.6, 4.1, 4.2 ms | 2026-11-18 | Chromium headless shell 1252 (Playwright 1.64.1) | Apple M5, 16 GB, macOS 26.6.2 | 1f226ca + uncommitted working tree | 390 lanes, 621 connections, 97 junctions, 176 edges (geo-agent producer sample, `net-local`, 467 KB) | Same test; lookup to feature state (polygon and turn movements), not to the next painted frame |

## Still open

- Production-build measurements of 14.1 (first render, click to highlight, validator), 20 runs
  each with median and p95, on a human-run browser. Record them in the Targets table.
- The demand validator on a realistic OD table (the measured row uses 2 cells).
- The geometry rows above come from a 390-lane sample, not from a full study area at the 4 km² cap; re-measure on a capped area, and in a production build, before treating any target as met.
