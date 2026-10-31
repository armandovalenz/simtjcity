# SimTJ City — design system input

This file is the design brief uploaded to Google Stitch via `upload_design_md` +
`create_design_system_from_design_md`, so that generated mockups inherit the
product's real constraints instead of generic defaults.

Every constraint below traces to `.kiro/steering/product.md` or a spec
requirement. Vocabulary follows `.kiro/steering/glossary.md`.

## Product

SimTJ City is a traffic intervention sandbox over real Tijuana street geometry.
A user selects a bounded study area, edits the street network in 2D, saves the
edits as an immutable scenario version, runs a SUMO microsimulation, replays it
in 3D, and compares candidates against a baseline.

It explores *potential* effects. It never predicts or certifies outcomes.

## Audience and device

Urban planners and transport analysts doing deliberate, reversible work.
**Desktop only** — mobile layouts are explicitly out of MVP scope. Dense
information is expected and welcome; this is an operational tool, not a
consumer app.

## Tone

SimCity-inspired and approachable, but operational and data-driven. A planning
instrument, not a toy. Confident and quiet rather than playful. The user should
always be able to answer "where did this number come from?"

## Hard visual constraints

1. **Reserve red / amber / green for data.** The congestion color ramp and the
   signal-phase editor own those hues. UI chrome, primary actions and navigation
   must not compete with them. Primary brand color is therefore blue-violet.
2. **Map surface is the subject.** Chrome is recessive: panels, toolbars and
   inspectors frame the map and never obscure the active selection. Dark
   application chrome keeps light map tiles and data overlays dominant.
3. **Status labels are first-class UI, not footnotes.** `LIVE` and `REPLAY`
   badges, and the synthetic-demand disclosure, are always visible when
   applicable. They are product promises.
4. **Provenance is always reachable.** Any displayed metric exposes its source
   run, scenario version, network revision, demand revision and seed.
5. **Validation errors name the affected feature IDs** and are actionable. They
   block simulation rather than warning softly.
6. **Comparisons disclose comparability.** Mismatched network, demand, seed,
   duration or engine version is shown prominently, and blocks a causal claim.
7. **Branching, not overwriting.** Saving creates an immutable scenario version.
   The UI should make editing feel cheap and reversible, never destructive.

## Accessibility — P0, not polish

REQ-2D-EDITOR-07 makes this a release requirement.

- Full keyboard operation of select, edit and save paths, with a visible focus
  ring at all times and a sane focus order.
- Screen-reader labels and status announcements for validation state, run
  progress and LIVE/REPLAY transitions.
- WCAG AA contrast minimum for text and for UI state indicators.
- **Color is never the only channel.** Congestion, direction and signal state
  each carry a second cue: a label, icon, pattern or numeric value. Many
  transport analysts are red-green colorblind, and this app is built on a
  red-green ramp.

## Theme tokens

| Token | Value | Reason |
|---|---|---|
| Color mode | `DARK` | Keeps map data and overlays dominant; standard for geospatial tooling |
| Primary / seed | `#4F46E5` | Blue-violet, clear of the red/amber/green data ramp |
| Color variant | `TONAL_SPOT` | Restrained, operational, not expressive |
| Headline font | `SPACE_GROTESK` | Slight technical character without novelty |
| Body font | `INTER` | Dense UI legibility at small sizes |
| Label font | `INTER` | Consistent with body |
| Roundness | `ROUND_EIGHT` | Modern but not toy-like |

Two alternatives worth generating as variants rather than assuming:

- **Body font `ATKINSON_HYPERLEGIBLE_NEXT`** — purpose-built for low-vision
  legibility. Given accessibility is P0, this may beat Inter on merit.
- **`LIGHT` color mode** — needed regardless for a daylight/field setting, and
  worth seeing before committing to dark-first.

## Out of scope for mockups

Mobile and tablet layouts, marketing or landing pages, onboarding flows,
billing, and any screen implying measured real-world data or a prediction
guarantee.
