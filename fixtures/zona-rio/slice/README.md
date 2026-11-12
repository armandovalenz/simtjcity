# Slice_Config values (R-GEO-1)

`slice.json` holds the geo-agent values for `tests/e2e/config/slice.json` (integrated-e2e A-08).
Read-only for other agents; the integration owner copies it. Derived only from the committed
fixture in `..`; no new third-party data (OSM ODbL, see `../ATTRIBUTION.md`).

| Field | Value | Why |
|---|---|---|
| `studyArea.box` | the Fixture_Boundary, `[longitude, latitude]`, about 1.56 km² | The zone fixture's 50 gateway edges cross this box's sides and were validated against it, so the zones validate against the newly prepared revision. A smaller box would drop gateways. |
| `operation` | `REVERSE_DIRECTION` on `758441589#1` | One-way (no `-758441589#1` twin), canonical, 2-lane secondary edge, in the study area, not a gateway. Used by 59 fixture routes. |
| signal alternative | junction `cluster_4688423691_7230256432`, `phase-0` (39 s) | Inside the box, 4 phases. Use `SET_SIGNAL_PHASE` with `durationSeconds` 45 if the signal operation is preferred. |
| `seed`, `alternateSeed` | 42, 43 | 42 matches the demand fixture. |
| `durationSeconds`, `checkSimTimeSeconds` | 1800, 600 | Demand window is 3,600 s of departures; 600 s is inside it. |
| `demand.inputs` | the `trafficInputs`, `odMatrix`, `timeProfile` of `../demand/od-inputs.json`, `seed` 42 | Written against the zone fixture. **SYNTHETIC_DEMAND**: assumptions, not observed traffic. |

## Not provided (blocker)
`failedRun` is `null`. The fixture network has **no transit stops** (`transitStopIds` is
empty: the extract's bus relations produced none inside the box), so there are no real
`stopIds` to disconnect. Inventing stop IDs would fail reference validation
(`UNKNOWN_REFERENCE`). Unblock: either add stops to a rebuilt reference (changes
`net-fixture-zona-rio-v1`, needs a decision) or let the e2e failed-run use another
VALIDATION_FAILED trigger.

## Not verified
SUMO is not installed on this machine, so routability and runtime of the baseline within the
timeouts were not run. The edge is chosen from the committed demand routes only.
