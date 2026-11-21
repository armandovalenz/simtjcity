# Editor measurements (scenario-setup-ux)

Measured values only. No target is asserted, and nothing below is a pass or a fail. Every number
says what ran and where. Anything not measured is listed under "Not measured".

## Measured

| What                                                                    | Value                                            | How it was taken                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Study area box redraw: last pointer move to updated box source (R13.21) | 14.0 ms, 43.9 ms, 135.3 ms (three separate runs) | `setup/SetupPanel.browser.test.tsx`, real MapLibre over SwiftShader in headless Chromium, `fixtures/zona-rio/boundary.geojson`, real pointer events through `userEvent`. The value is the time until `getSource('ed-box').serialize().data` changed, polled every 5 ms, so it includes the poll interval and React's render. The spread across runs is large; one number would mislead. |
| Road segment name fallback "near {street}" (R2.4, design risk 3)        | 0.135 ms per lookup                              | `setup/plain-terms/road-name.test.ts`, Node under Vitest, brute force over 1,009 named segments, 200 lookups. See the caveat below.                                                                                                                                                                                                                                                     |
| Setup step bodies open at once, Area mode (R12.2)                       | 1                                                | `setup/scripted-task.test.tsx`, committed test network                                                                                                                                                                                                                                                                                                                                  |
| Disclosures open at once, Area mode (R12.2)                             | 0 of 5                                           | same test; the Details region is collapsed                                                                                                                                                                                                                                                                                                                                              |
| Step 1 scripted task (R12.1)                                            | 4 clicks, 6 keystrokes                           | same test: whole area, type a 6-letter name, Prepare area, Open study area                                                                                                                                                                                                                                                                                                              |

Caveat on the road name lookup: the committed Zona Río fixture carries no street names (0 of 3,027
edges have `name`), so the test gives every third edge a **synthetic** name to measure the lookup
cost over real geometry. It says nothing about real Tijuana street coverage.

## Not measured

- **Label count, label overlaps and frame time of the overlay on Zona Río, before and after (R9.11,
  R12.2).** This branch has no zone or gateway label layer: `zones` is a placeholder in the session,
  and the per-gateway text labels the spec describes are not on `main`. There is nothing to count
  before or after. The label budget is a pure function with a property test only.
- **Panels visible at once before the change.** The old layout was not captured.
- **Clicks and keystrokes for the whole path from a blank area to a created scenario.** Steps 2 to 6
  run over stubs (see `README.md`), so only Step 1 can be scripted. No count from the old flow
  exists on this branch.
- **Moderated walkthrough (R12.3).** No walkthrough ran. No person who did not build the feature has
  used this flow, so there is no completion rate and no list of confusing terms.
- **No usability improvement is claimed** (R12.4). The numbers above do not show one.
