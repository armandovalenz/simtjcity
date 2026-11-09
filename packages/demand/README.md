# simtj-demand

Builds an immutable, seeded demand revision for one `READY` network revision and one zone set
revision, with SUMO `od2trips` and `duarouter` through `sumolib`. Python 3.12, `uv`.

## Synthetic label rule

**Every output of this package is synthetic.** OD volumes are assumptions, not observations.
Every demand revision carries `synthetic: true` and `dataLabel: "SYNTHETIC_DEMAND"`, and
`read_demand_revision` always returns both. There is no option that turns the label off or marks
volumes as observed; the CLI rejects `--synthetic`, `--no-synthetic` and `--observed`
(`VALIDATION_ERROR` at `/synthetic`). Never present this demand as observed city traffic.

## Public API

- `simtj_demand.read.read_demand_revision(project_id, demand_revision_id, *, store, blobs)` returns
  a `DemandRevisionView` for a `READY` pointer. A missing or `FAILED` pointer raises
  `BuilderError("NOT_FOUND")`. The manifest checksum is verified against the pointer's
  `manifestChecksum`; a mismatch raises `INTERNAL_ERROR`.
- `simtj_demand.routability.check_route_file(route_xml: bytes, net_path: Path)` returns a
  `RoutabilityReport` (requested, routed and unroutable counts, per-class counts, every
  unroutable trip ID). Requested trips are the vehicles in the file. It holds no store, bucket or
  manifest handle, so it cannot modify a demand revision. An unparsable network raises
  `NETWORK_PARSE_FAILED`. Simulation-lifecycle calls it for candidate checks (X-04).
- `simtj_demand.orchestrator.run_build(job, deps)` is the build orchestration used by the Fargate
  entrypoint `python -m simtj_demand.task`. `pipeline.build_artifacts` is the pure-ish pipeline
  below it. Neither takes a patch set or scenario version: a demand revision depends on the
  network revision and zone set only (checked in `test_static.py`).

### CLI (`uv run simtj-demand ...`)

| Command | Purpose |
|---|---|
| `build-local --request --network --zone-set --out` | Build five files from directories. No AWS call; real SUMO tools. |
| `rebuild-fixture [--check]` | Rebuild `fixtures/zona-rio/demand/`, or with `--check` compare with `CHECKSUMS` and write nothing. |
| `check-routes --routes --network` | Print the `RoutabilityReport` of a route file as JSON. |

Exit codes: 0 success, 1 failure (Error_Envelope with `correlationId` last on stderr), 2 usage error.

## Run-time load order (SD-12, X-04)

`routes.rou.xml` holds vehicles only. Its vTypes live in `vtypes.add.xml`. A SUMO run **must load
`vtypes.add.xml` as an additional file before `routes.rou.xml`**. Embedding the vTypes in the route
file makes SUMO reject duplicate vType IDs. `simulation-agent` owns this load order (X-04).

## Fixture

`fixtures/zona-rio/demand/` is the committed Zona_Rio_Demand_Fixture (`demand-fixture-zona-rio-v1`,
seed 42, 300 trips). See its `README.md`. Checksums are only guaranteed between builds on the same
architecture and SUMO version; the committed ones were built with SUMO 1.28.0 on arm64 (R-C).
x86_64 is unverified.

## Measured times

Measured on Apple M5, macOS, arm64, `eclipse-sumo` 1.28.0 wheel. Full tables and method are in
[`PERFORMANCE.md`](PERFORMANCE.md).

- Fixture build: about 0.9 s wall clock per CLI call, including `uv run` start-up (single runs).
- `build_artifacts` on the fixture network: about 0.5 s per call (derived from property wall time).
- SUMO properties 1, 4, 5 and 7: 258.80 s together at 100 examples each.
- Hypothesis profile: `local` and `ci`, 100 examples (central `conftest.py`).

Any performance target not listed above is a **hypothesis** until measured.

## Tests

```bash
uv run pytest packages/demand             # everything, SUMO tests included
uv run pytest packages/demand -m "not sumo"
uv run pytest packages/demand -m sumo
```

A suite-wide autouse fixture captures stdout, stderr and logger output and fails a test on
`X-Amz-Signature`, the `Eclipse SUMO` tool marker, OD structure (`odMatrix`, `vehiclesPerHour`,
zone-pair keys) or a log field outside the closed set.
