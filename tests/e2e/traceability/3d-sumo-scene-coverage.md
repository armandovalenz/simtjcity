# 3d-sumo-scene coverage split (X-06)

`matrix.md` lists only tests carrying an `@req` tag that the trace generator finds. As of this branch, no
`REQ-3D-SUMO-SCENE-*` tag exists outside `tests/e2e`, so every row except 14 shows `_none_`. That is not a
claim that the other rows are untested; the owning agents' unit and property tests land in their own packages and
will appear in the matrix when they carry the tag. This table states the intended split and what e2e actually runs.

| Requirement | Intended coverage | Covered by e2e today |
|---|---|---|
| 01 Lane/junction surfaces | unit/fixture (`packages/playback`, web playback) | no |
| 02 Markings and arrows | unit (`packages/playback`) | no |
| 03 Fallback without NetworkGeometry | unit | no |
| 04 Load/validate NetworkGeometry | unit/property (`packages/playback`, contracts) | no (the default-demand spec only checks the network manifest lists `network-geometry.json` with matching checksums) |
| 05 SignalStateChunk contract | contracts unit/property | no |
| 06 Runner exports signal states | `containers/sumo-runner` tests (needs SUMO) | no |
| 07 Manifest listing, checksum, presign | `services/simulation` unit | no |
| 08 Signal timeline/chunk loading | unit/property (`packages/playback`) | no (X-06 replay-path signal/legend steps not written) |
| 09 Signal heads in scene | WebGL: example/fixture only | no |
| 10 Runs without signal states | unit | no |
| 11 Vehicles per class on lane | unit/property | no |
| 12 Layer order | unit | no |
| 13 Buses from transit lines only | demand unit tests | partial: the default build is asserted to contain no `bus` trips (tagged under 14) |
| 14 Motorcycles in default demand | demand unit/property (Hypothesis) | yes, `default-demand.spec.ts` backend chain: version constant, manifest version, 87/5/8 `defaultProfile.vehicleClassSplit`, `type="motorcycle"` trips. Needs the real builder and `default-demand-1.1.0` zone/demand fixtures |
| 15 Measured performance | human-run benchmark | no |
| 16 Truthfulness labels | web unit + e2e | partial: the editor panel asserts the synthetic label and assumptions version (tagged elsewhere), not the 3D legend |
| 17 Accessibility, i18n, layer controls | web unit + axe | no |

The signal and legend steps in the replay path (X-06 second clause) are not implemented here: they need a
SUMO run with signal-state chunks and the 3D playback UI, neither of which the default-demand Local_Stack provides.
