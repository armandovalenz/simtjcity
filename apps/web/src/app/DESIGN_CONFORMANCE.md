# Shell design conformance

References (read-only, human-owned): `design/screens/01-project-overview` (full screen) and the
top header of `design/screens/02-editor-2d-roads`. Mockups show look and layout only. Where a
mockup conflicts with `product.md` or a spec, the requirement wins (`design/screens/REVIEW.md`).

Action key: **Done** = implemented in this change. **Omit** = deliberately not built, with reason.

## App bar

| Region                        | Mockup                             | Before                     | Action                                                                                                                                                                                                                  |
| ----------------------------- | ---------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Logo and brand                | Glyph tile + "SimTJ City"          | Text only                  | **Done**: inline decorative SVG glyph + name (`Brand`).                                                                                                                                                                 |
| Project selector              | Folder icon, project name, chevron | None                       | **Done**: `ProjectSelector`, a link to `/projects` showing the loaded project's name. Name reaches the header through `ProjectChromeContext`.                                                                           |
| Menu (hamburger)              | Left-most icon                     | None                       | **Omit**: no side navigation exists to toggle.                                                                                                                                                                          |
| Global search                 | Wide search field with `/` hint    | None                       | **Omit**: no search endpoint; cross-project and spatial search are out of MVP scope (`product.md`). A field with no backing data would be a fake control.                                                               |
| Primary action                | "Simular propuesta" (blue button)  | None                       | **Done**: "Run simulation" on the overview. **Disabled with a visible reason** (`aria-describedby`): no run-launch flow exists in the web app yet (screen 04 is missing). It becomes a link to that flow when it ships. |
| Secondary action              | "Sincronizar red"                  | None                       | **Omit**: no endpoint.                                                                                                                                                                                                  |
| Notifications, help, settings | Icon buttons                       | None                       | **Omit**: no backing feature; unlabeled icon buttons would be dead controls.                                                                                                                                            |
| Avatar                        | Initials circle                    | "Account menu" text button | **Done**: compact ghost button, decorative initials circle (a user icon when there are no initials) and a chevron. "Account menu" is the `aria-label` and the tooltip.                                                 |
| Language switcher             | Not in mockup                      | Present                    | Kept (es-MX / en-US requirement). Compact ghost button: flag and two-letter code ("ES", "EN"). The accessible name stays "Language: <full name>"; the tooltip shows the full name.                                     |

### Header row (top-nav refresh)

One sticky row, 56 px high, white surface with the `border` hairline at the bottom. DOM, visual and
tab order are the same: brand home link, slanted hairline, project selector, hairline, Primary_Navigation,
then the language switcher and the Account_Menu at the right. The brand and project read as a
breadcrumb ("SimTJ City / project"). Every control is a 36 px ghost (`app/layout/header-classes.ts`):
no border or fill at rest, the `border` hairline and `surface-hover` on hover and while its menu is
open, the shared `focus-ring` outline on keyboard focus, and `motion-safe` 150 ms color transitions.
Tooltips on the two menu buttons stay closed while their menu is open (`Tooltip suppressed`), so
they never cover it. Below 1,280 px the row scrolls horizontally, as before. No new tokens, colors
or fonts; there is no translucent surface token, so the header stays opaque (no backdrop blur).

## Secondary navigation tabs

| Region                                        | Mockup                                            | Before                   | Action                                                                                                                               |
| --------------------------------------------- | ------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Tab row                                       | Second row under the title, active tab underlined | Tabs in their own row    | **Changed**: the navigation moved into the single header row, after the project. Current page: `aria-current="page"`, semibold text and a 2 px `primary` underline on the row's bottom edge. |
| Resumen / 1. Plan 2D / 2. Simular 3D / 3. Comparar (+ Miembros) | Four tabs                                         | Same four, role-filtered | Kept, same order and routes. Overview and Members are plain items with an icon, split off by hairlines. The three workflow tabs are a stepper: a number badge (outlined; filled `primary` when current), the label without its number, and a chevron between steps. The full catalog label ("1. Plan 2D") stays the accessible name. |
| Escenarios                                    | Fifth tab                                         | Not present              | **Omit**: there is no scenarios route. The overview carries the scenarios table instead. Members stays for roles that may manage it. |
| Tab icons                                     | Material Symbols                                  | None                     | **Done, different icons**: Lucide icons (bundled SVG) on Overview and Members; the steps show number badges instead.               |

## Status chips

| Chip                                              | Mockup              | Action                                                                                                                                                                         |
| ------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Engine version ("SUMO 1.21.0")                    | Next to the title   | **Omit**. The `Run` contract carries only a fingerprint hash, not `sumoVersion`; the version belongs to the result manifest (`REVIEW.md`). Show it where a manifest is loaded. |
| Analysis window ("Pico Matutino AM", 07:00-09:00) | Chip and card title | **Omit**: no data source.                                                                                                                                                      |
| Synthetic / simulated labels                      | Not in mockup       | Kept: the Label_Bar stays visible on every route.                                                                                                                              |

## Project overview

| Region                                         | Mockup                               | Before               | Action                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------- | ------------------------------------ | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Breadcrumb                                     | Org > network > area                 | None                 | **Done**: Projects > project name (`Breadcrumb`).                                                                                                                                                                                                                                                |
| Header                                         | Title, chips, actions                | Title + created date | **Done**: title, created date, primary action.                                                                                                                                                                                                                                                   |
| Sync banner ("Calibración SUMO completada")    | Green banner                         | None                 | **Omit**: demand is synthetic and uncalibrated (`REVIEW.md`).                                                                                                                                                                                                                                    |
| Map card with layer tabs                       | Embedded map                         | None                 | **Omit**: out of shell scope; no map on the overview in MVP.                                                                                                                                                                                                                                     |
| KPI cards                                      | Travel time, delay, speed, LOS, PTI  | None                 | **Done, different content**: three cards with real counts: study areas (with how many are READY), scenarios, runs. Metrics outside D-02, LOS/HCM, PTI and baseline deltas are discarded by `REVIEW.md`. A list that fails to load shows "Not available", never `0`. A truncated page shows `N+`. |
| Scenarios table                                | Name, ID, status, cost, LOS, actions | None                 | **Done**: name, ID (monospace), latest version, created, "Open (2D)". Cost, LOS and a status column are omitted: no data source.                                                                                                                                                                 |
| Study areas list                               | Not in mockup                        | None                 | **Done**: name, ID, status pill (text + dot).                                                                                                                                                                                                                                                    |
| Recent runs                                    | Activity log                         | None                 | **Done**: run ID, scenario, version, status, created, "Live" or "Replay" link (needs `run.replay`). Now the shared project runs list (`runs/ProjectRunsList`): first 10 rows, "Watch live" / "Replay 3D" / "Replay 2D" / "Details" by status, "View all runs" to `/projects/:id/runs`. Built from the scenarios list plus per-scenario runs (batches of 50 scenarios / 200 runs).                                                                                                                           |
| Highlights card, quick-access links, audit log | Marketing text, PDF export           | None                 | **Omit**: invented content or no feature behind it.                                                                                                                                                                                                                                              |
| Delete project                                 | Not in mockup                        | In a panel           | Kept, under "Manage project", Admin only.                                                                                                                                                                                                                                                        |

## Page layout slots for feature pages (for map-editor-agent)

All are shared props or components; features never import from `app/`.

| Slot                  | How to use                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Full-height map page  | `LayoutShell fullHeight` (already set by `routes.tsx` for the editor, playback and live routes). Root is `h-dvh flex-col`; `<main>` is `min-h-0 flex-1 overflow-auto`. Feature root should use `h-full` and own its scrolling.                                                                                                                                                                   |
| Page status bar       | Bottom strip: `StatusBar` from `shared/ui` (`label` is the translated accessible name). On full-height pages the Label_Bar (SYNTHETIC / SIMULATED / LIVE / REPLAY) is shown at the bottom by CSS `order-last`; DOM and focus order are unchanged. Put feature facts (cursor, draft state) in a `StatusBar` as the last child of the feature root, or leave the Label_Bar as the page status bar. |
| Breadcrumb            | `Breadcrumb` from `shared/ui` (last item is the current page).                                                                                                                                                                                                                                                                                                                                   |
| Header                | The app bar and tab row come from the shell. Feature toolbars (Undo, Redo, Save) stay in the feature.                                                                                                                                                                                                                                                                                            |
| Components and tokens | `KpiCard`, `StatusPill`, `StatusBar`, `Breadcrumb`, `Panel`, `Button`, `DataChip` in `shared/ui`; colors from `shared/a11y/tokens.css`.                                                                                                                                                                                                                                                          |

## Keyboard, language and accessibility

Project selector, tabs, table actions and the account menu are native links and buttons in DOM
order. Tables use `<th scope>`; row actions carry a screen-reader-only target name. New strings
are in both catalogs (`projects.*`, `nav.changeProject`). Decorative SVG is `aria-hidden`.

## Theme light (Google Cloud style)

Product owner decision: the chrome is light, after the palette in `design/screens/*/screen.html`. `shared/a11y/tokens.css` is the only token source; `tokens.ts` mirrors the colors and `theme/theme.test.ts` checks AA contrast for each text/background pair and UI pair.

- Token names are unchanged. Values: `surface` / `surface-raised` #ffffff, `surface-sunken` #f8f9fa, `surface-overlay` / `surface-hover` #f1f3f4, `on-surface` #202124, `on-surface-muted` #5f6368, `border` #dadce0, `border-strong` #80868b (3:1 for form borders), `primary` #1a73e8, `primary-hover` #1557b0, `danger` #d93025, `danger-text` #c5221f, `focus-ring` #1a73e8.
- New tokens: `surface-hover`, `primary-container`, `on-primary-container`, `danger-container`, `on-danger-container`, `warning-container` (#fcecb5), `on-warning-container`, `success-container`, `on-success-container`, `map-overlay-bg/fg/border`, and `--elevation-raised` / `--elevation-overlay` (Tailwind `shadow-raised`, `shadow-overlay`).
- Chips: LIVE green, REPLAY purple, SYNTHETIC amber (#fcecb5), SIMULATED blue, each a light tint with dark text, pill-shaped, with a text label and a dot.
- Cards are flat with a 1 px border and gain a shadow on hover. The header is white with a bottom border, and the active tab has a 2 px primary underline. Primary buttons are filled, secondary are outlined with primary text.
- Fonts: Inter (OFL, self-hosted) for body and headings. Google Sans is proprietary, so it is not used. Links use `on-primary-container` (#174ea6) so they pass 4.5:1 on every surface.
- Dialog backdrop is black at 40%. `color-scheme` is `light`.

Feature-level hardcoded dark colors are listed in the follow-up pass section below.

### Feature hardcoded colors for the follow-up pass (editor 37, playback 8, realtime 0, comparison 0)

```
features/playback/bench/playback.bench.ts:236:        layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e8e8e8' } }],
features/playback/layers/telemetry-layer.ts:52:          'circle-color': '#FFFFFF',
features/playback/layers/telemetry-layer.ts:54:          'circle-stroke-color': '#C2185B',
features/playback/layers/building-layer.ts:70:        'fill-extrusion-color': '#C9CCD1',
features/playback/layers/highlight-layer.ts:40:      paint: { 'line-width': 6, 'line-color': '#C2185B' },
features/playback/layers/highlight-layer.ts:52:        'circle-color': '#FFFFFF',
features/playback/layers/highlight-layer.ts:54:        'circle-stroke-color': '#C2185B',
features/playback/testing/browser-harness.tsx:49:    layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e8e8e8' } }],
features/editor/map/layers.ts:166:          'text-halo-color': '#ffffff',
features/editor/map/layers.ts:183:          'circle-color': '#ffffff',
features/editor/map/layers.ts:206:          'circle-color': 'rgba(0,0,0,0)',
features/editor/map/layers.ts:254:          'text-halo-color': '#ffffff',
features/editor/map/layers.ts:271:const HALO = { 'text-halo-color': 'rgba(255,255,255,0.85)', 'text-halo-width': 1.2 } as const;
features/editor/map/layers.ts:298:        paint: { 'line-color': '#1d4ed8', 'line-width': 2 },
features/editor/map/layers.ts:308:        paint: { 'line-color': '#7c2d12', 'line-width': 2, 'line-dasharray': [3, 2] },
features/editor/map/layers.ts:331:        paint: { 'text-color': '#111827', ...HALO },
features/editor/map/layers.ts:357:        paint: { 'text-color': '#7c2d12', ...HALO },
features/editor/map/layers.ts:386:        paint: { 'text-color': '#111827', ...HALO },
features/editor/map/layers.ts:411:          'line-color': '#6d28d9',
features/editor/map/layers.ts:427:          'line-color': '#6d28d9',
features/editor/map/layers.ts:483:        paint: { 'fill-color': '#111827', 'fill-opacity': 0.35 },
features/editor/map/layers.ts:493:        paint: { 'line-color': '#111827', 'line-width': 2 },
features/editor/map/layers.ts:504:        paint: { 'text-color': '#111827', ...HALO },
features/editor/map/layers.ts:541:          'circle-color': '#ffffff',
features/editor/map/SelectionChip.tsx:88:      className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-full
features/editor/map/images.ts:16:const INK = '#111827';
features/editor/map/images.ts:17:const ACCENT = '#7a2e0e';
features/editor/map/images.ts:85:      ctx.fillStyle = '#ffffff';
features/editor/map/images.ts:98:      ctx.fillStyle = '#0f6b3a';
features/editor/map/images.ts:100:      ctx.fillStyle = '#ffffff';
features/editor/map/palette.ts:7:  /** Lane and junction fill: `--surface-overlay`. */
features/editor/map/palette.ts:8:  laneFill: COLOR_TOKENS['--surface-overlay'],
features/editor/map/palette.ts:9:  /** Lane casing and low-zoom edge line: `--surface-sunken`. */
features/editor/map/palette.ts:10:  casing: COLOR_TOKENS['--surface-sunken'],
features/editor/map/palette.ts:15:  /** Lanes that are closed or not for motor vehicles, when shown: `--border-strong`. */
features/editor/map/palette.ts:16:  auxLane: COLOR_TOKENS['--border-strong'],
features/editor/map/palette.ts:17:  /** Context edges outside the study area: `--border-strong`. */
features/editor/map/palette.ts:18:  context: COLOR_TOKENS['--border-strong'],
features/editor/map/palette.ts:23:  /** Halo behind map text: `--surface-sunken`. */
features/editor/map/palette.ts:24:  textHalo: COLOR_TOKENS['--surface-sunken'],
features/editor/map/palette.ts:26:  issue: '#b42318',
features/editor/map/palette.ts:28:  change: '#7a2e0e',
features/editor/map/palette.ts:30:  preview: '#5b21b6',
features/editor/map/palette.ts:32:  route: '#0f6b3a',
features/editor/area-mode/CreateScenarioDialog.tsx:139:      className="m-auto max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-line-str
```
