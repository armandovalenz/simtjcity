# Mockup review against requirements

Mockups show look, feel and layout only. Where a mockup conflicts with
`product.md` or a spec requirement, the requirement wins and the mockup content
is discarded. Spanish copy in the mockups is placeholder, not the approved
Message_Catalog (web-shell-auth A-11).

## Visual direction

The visual style takes inspiration from the Google Cloud console: dense panels,
tabs, tool rail, monospace IDs and status chips. Google Fonts and Material
Symbols icons are approved for the web app (user decision, 2026-10-31). This
covers fonts and icons only. Maps, routing, traffic and other Google Platform
services stay out; the map stack is MapLibre + licensed vector tiles + Three.js.

## Adopt (layout and interaction)

| Pattern | Seen in | Requirement it serves |
|---|---|---|
| Top tab bar Resumen / Plan (2D) / Simular (3D) / Comparar / Escenarios | all | web-shell-auth R4 routes |
| Left tool rail (Vías, Sentidos, Semáforos, Rutas, Paradas, Capas) | 02, 03 | 2d-editor R2–R4, R8 |
| Map left, inspector panel right | 02, 03, 05, 06 | 2d-editor Inspector_Panel, 3d-playback Scene_Summary |
| Breadcrumb with scenario name and draft state; Undo / Redo / Save | 02 | 2d-editor R5, R11 |
| Ordered stop list with PK and headway selector | 03 | 2d-editor R4 |
| Layer checklist with legend | 03, 06 | 3d-playback R2, R5 |
| Lifecycle stepper with progress, Pause / Cancel | 05 | realtime-mqtt R4, R9; simulation-lifecycle R6 |
| Replay timeline with sim clock, step, speed, mode badge | 06 | 3d-playback R4, R7, R10 |
| Scenario table with status per row | 01 | scenario-comparison R9, web-shell-auth R7 |
| Status bar with synthetic-data note | 02, 03, 05 | web-shell-auth R9 (needs to become the Label_Bar) |

## Discard (conflicts with requirements)

| Mockup content | Conflict | Rule |
|---|---|---|
| Google Maps Platform WebGL, Vector Maps, Satélite, Google Routes API metrics (06) | Locked stack is MapLibre + licensed vector tiles + Three.js | tech.md; ADR required to change |
| "Tráfico en Tiempo Real", "Tráfico en Vivo", traffic colour layer during a run (05, 06) | Shows observed traffic beside simulated output | product truthfulness 1–2 |
| "Aforo Base Calibrado", "calibrados con matriz de demanda Tijuana 2024", "Calibración SUMO completada", R² = 0.94, IMPLAN/IMOS endorsement (01, 02, 03, 05) | Demand is synthetic and uncalibrated in MVP | product truthfulness 1; synthetic-demand R7 |
| Capacity projection +25% flow, −38 s delay, population served, modal capture, commercial speed on edit screens (02, 03) | Numbers on unsimulated changes | 2d-editor R12; ai-agents.md |
| Preliminary metrics and "Favorable" while running (05) | Results before a verified manifest | simulation-lifecycle R5; no fabricated success |
| Cost and investment estimates, budget bar (01, 02, 03) | Out of MVP scope, no data source | YAGNI; needs product decision |
| LOS / HCM levels, PTI index, Onda Verde engine (01, 06) | Metrics outside the D-02 set | D-02 |
| Lane add, design speed, HOV, ramp geometry (02) | Not an operation type in the patch set contract | data-contracts R4, R7 |
| "SUMO-TJ v4.1" and "SUMO 1.21.0" in one screen | Engine version must come from the result manifest | simulation-lifecycle R10 |
| EPSG:32611 / EPSG:6369 badges | SUMO x/y never shown; UI is WGS84 | geospatial.md |
| Live and replay visuals mixed; "Paso 5 Gemelo 3D" | LIVE vs REPLAY must be distinct | 3d-playback R7 |
| Comparison deltas without comparability check, single seed note, units, provenance (01) | | scenario-comparison R3, R7, R8 |

## Missing screens

Run launch (04), comparison detail, AI proposal review, evaluation report,
study area selection, sign-in and language switcher.
