# Design: fixture-playas-otay

## Flow

```
Admin draws box (<= 4 km², inside FIXTURE_BOUNDARY)
  -> API validates (unchanged) -> network-prep Fargate task
     -> fetch_fixture(blob, prefix, pin, work/fixture)     # new
        1. read <prefix>SHA256SUMS, require sha256 == pin
        2. refuse names that are absolute or leave work/fixture
        3. download every listed file
     -> verify_fixture(work/fixture)                        # unchanged
     -> buffer, extract (complete ways), netconvert, gates  # unchanged
```

`fetch_fixture` is in `packages/geospatial/prep/src/simtj_geoprep/task.py`. It uses the existing `BlobPort`, so the same bucket and role as the transit catalog reads. No new port.

## S3 layout

```
fixtures/tijuana-playas-otay/<extract-date>/
  SHA256SUMS
  source.osm.xml.gz
  ATTRIBUTION.md
  boundary.geojson
```

Objects are written once by an offline publisher. The pin (sha256 of `SHA256SUMS`) is in CDK context, so changing the data is a reviewed change.

## Decisions

- Pin the checksum list, not each file: one value to review, and the list already names the files.
- Keep `boundary.geojson` in git. The API embeds it at build time and a test keeps both copies equal. Only the large source moves.
- Keep the Zona Río reference network as the editor and playback test fixture. Only the outer rectangle and the production source change.
- Rectangle north edge at lat 32.53 avoids a polygon. Otay Mesa north of it stays out until polygons are supported.

## Correctness properties

- Property 1: FOR ALL SHA256SUMS content whose hash differs from the pin, `fetch_fixture` raises `SOURCE_CHECKSUM_MISMATCH` and writes no file. Validates R1.3.
- Property 2: FOR ALL listed names that are absolute or contain `..` segments leaving the directory, `fetch_fixture` raises `SOURCE_UNAVAILABLE` and writes no file. Validates R1.6.
