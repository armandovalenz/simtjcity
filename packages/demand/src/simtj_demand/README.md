# simtj-demand

Builds an immutable, seeded demand revision for one `READY` network revision and one zone set
revision (SUMO `od2trips` + `duarouter` through `sumolib`).

**Every output of this package is synthetic.** OD volumes are assumptions, not observations,
and every demand revision is labeled `SYNTHETIC_DEMAND`. Never present them as observed city
traffic.
