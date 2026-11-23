import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ZONA_RIO_FIXTURE_DIR } from '../../fixtures.js';
import {
  DEFAULT_TIJUANA_BBOX,
  DEFAULT_USER_AGENT,
  OverpassError,
  buildQuery,
  fetchTransitRoutes,
  importTransitRoutes,
  normalizeOverpass,
  processOverpass,
  renderReportMarkdown,
  validateCandidates,
  type BBox,
  type HttpClient,
  type HttpRequest,
  type OverpassElement,
  type OverpassResponse,
} from './index.js';

const FIXTURE_DIR = join(ZONA_RIO_FIXTURE_DIR, '..', 'transit-import');
const fixtureText = readFileSync(join(FIXTURE_DIR, 'overpass-routes.json'), 'utf8');
const fixture = JSON.parse(fixtureText) as OverpassResponse;
const AT = '2026-11-08T00:00:00.000Z';
const WIDE: BBox = [-117.05, 32.5, -116.99, 32.55];
// Covers the fixture's measured extent (-117.0374, 32.4645, -116.9221, 32.5400).
const FIXTURE_BBOX: BBox = [-117.05, 32.46, -116.9, 32.55];
// The fixture holds only the member ways that were inside the Zona Río extract, so the two routes
// have real gaps where the other ways are absent. Happy-path tests widen the gap limit for that.
const PARTIAL_FIXTURE = { maxJoinGapMeters: 5000 } as const;

const ok = (text: string) => ({ status: 200, headers: {}, text });

/** Hand-made relation; each way is a list of [lon, lat]. Synthetic test data, not OSM. */
function relation(
  id: number,
  ways: Array<Array<[number, number]>>,
  tags: Record<string, string> = { type: 'route', route: 'bus' },
): OverpassElement {
  return {
    type: 'relation',
    id,
    tags,
    members: ways.map((w, i) => ({
      type: 'way' as const,
      ref: id * 100 + i,
      role: '',
      geometry: w.map(([lon, lat]) => ({ lat, lon })),
    })),
  };
}

describe('Overpass adapter', () => {
  it('builds one query with Overpass (south, west, north, east) order and all six modes', () => {
    const q = buildQuery([-117.1, 32.4, -116.9, 32.5]);
    expect(q).toContain('(32.4,-117.1,32.5,-116.9)');
    expect(q).toContain('bus|minibus|share_taxi|trolleybus|tram|train');
    expect(q).toContain('out geom');
  });

  it('rejects an inverted or non-finite bbox and unknown modes', () => {
    expect(() => buildQuery([-116.9, 32.4, -117.1, 32.5])).toThrow(/west < east/);
    expect(() => buildQuery([Number.NaN, 32.4, -117.1, 32.5])).toThrow(/finite/);
    expect(() => buildQuery(DEFAULT_TIJUANA_BBOX, ['ferry' as 'bus'])).toThrow(/modes/);
  });

  it('makes exactly one request on success, with a descriptive User-Agent and a timeout', async () => {
    const seen: HttpRequest[] = [];
    const http: HttpClient = (req) => {
      seen.push(req);
      return Promise.resolve(ok(fixtureText));
    };
    const res = await fetchTransitRoutes({ http, requestTimeoutMs: 1234 });
    expect(res.elements.length).toBeGreaterThan(0);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.headers['User-Agent']).toBe(DEFAULT_USER_AGENT);
    expect(DEFAULT_USER_AGENT).toMatch(/simtj/);
    expect(seen[0]?.timeoutMs).toBe(1234);
  });

  it('retries 429 and 503 with exponential backoff, honoring Retry-After', async () => {
    const statuses = [429, 503, 200];
    const sleeps: number[] = [];
    let calls = 0;
    const http: HttpClient = () => {
      const status = statuses[calls] as number;
      calls += 1;
      return Promise.resolve(
        status === 200
          ? ok(fixtureText)
          : { status, headers: status === 429 ? { 'Retry-After': '30' } : {}, text: '' },
      );
    };
    await fetchTransitRoutes({
      http,
      baseDelayMs: 1000,
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
    });
    expect(calls).toBe(3);
    expect(sleeps).toEqual([30_000, 2000]);
  });

  it('does not retry a 400 and reports a stable code', async () => {
    let calls = 0;
    const http: HttpClient = () => {
      calls += 1;
      return Promise.resolve({ status: 400, headers: {}, text: 'bad' });
    };
    await expect(
      fetchTransitRoutes({ http, sleep: () => Promise.resolve() }),
    ).rejects.toMatchObject({
      code: 'OVERPASS_FAILED',
      retryable: false,
    });
    expect(calls).toBe(1);
  });

  it('gives up after maxAttempts on network errors', async () => {
    let calls = 0;
    const http: HttpClient = () => {
      calls += 1;
      return Promise.reject(new Error('timeout'));
    };
    const err = await fetchTransitRoutes({
      http,
      maxAttempts: 3,
      sleep: () => Promise.resolve(),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OverpassError);
    expect(calls).toBe(3);
  });

  it('treats a 200 with a runtime-error remark as a failure, not a partial result', async () => {
    const http: HttpClient = () =>
      Promise.resolve(
        ok(JSON.stringify({ elements: [], remark: 'runtime error: Query timed out' })),
      );
    await expect(
      fetchTransitRoutes({ http, maxAttempts: 1, sleep: () => Promise.resolve() }),
    ).rejects.toMatchObject({ code: 'OVERPASS_BAD_RESPONSE' });
  });
});

describe('normalization', () => {
  it('stitches ways regardless of member direction', () => {
    const res = normalizeOverpass(
      {
        elements: [
          relation(1, [
            [
              [-117.0, 32.5],
              [-117.001, 32.5],
            ],
            [
              [-117.002, 32.5],
              [-117.001, 32.5],
            ], // stored reversed
            [
              [-117.002, 32.5],
              [-117.003, 32.5],
            ],
          ]),
        ],
      },
      { retrievedAt: AT },
    );
    expect(res.candidates[0]?.feature.geometry.coordinates).toEqual([
      [-117.0, 32.5],
      [-117.001, 32.5],
      [-117.002, 32.5],
      [-117.003, 32.5],
    ]);
    expect(res.candidates[0]?.joinGapsMeters).toEqual([]);
  });

  it('skips unsupported modes, missing geometry and non-finite coordinates with reasons', () => {
    const res = normalizeOverpass(
      {
        elements: [
          relation(
            1,
            [
              [
                [-117, 32.5],
                [-117.001, 32.5],
              ],
            ],
            { type: 'route', route: 'ferry' },
          ),
          { type: 'relation', id: 2, tags: { type: 'route', route: 'bus' }, members: [] },
          relation(3, [
            [
              [Number.NaN, 32.5],
              [-117.001, 32.5],
            ],
          ]),
        ],
      },
      { retrievedAt: AT },
    );
    expect(res.candidates).toHaveLength(0);
    expect(res.skipped.map((s) => [s.routeId, s.reason])).toEqual([
      ['osm-route-1', 'UNSUPPORTED_MODE'],
      ['osm-route-2', 'NO_WAY_GEOMETRY'],
      ['osm-route-3', 'INVALID_COORDINATE'],
    ]);
  });

  it('flags missing member geometry instead of hiding it', () => {
    const rel = relation(4, [
      [
        [-117, 32.5],
        [-117.001, 32.5],
      ],
    ]);
    const withNull: OverpassElement = {
      ...rel,
      members: [
        ...(rel.members ?? []),
        { type: 'way', ref: 9, role: '', geometry: [null, { lat: 32.5, lon: -117.001 }] },
      ],
    };
    const res = normalizeOverpass({ elements: [withNull] }, { retrievedAt: AT });
    expect(res.warnings.map((w) => w.code)).toContain('INCOMPLETE_MEMBER_GEOMETRY');
  });
});

describe('validation', () => {
  const line = (id: number, coords: Array<[number, number]>) => relation(id, [coords]);

  it('reports out-of-bounds, disconnected and duplicate routes instead of dropping them', () => {
    const { candidates } = normalizeOverpass(
      {
        elements: [
          line(1, [
            [-117.0, 32.51],
            [-117.001, 32.51],
          ]), // ok
          line(2, [
            [-117.0, 32.51],
            [-110.0, 32.51],
          ]), // outside
          relation(3, [
            [
              [-117.0, 32.52],
              [-117.001, 32.52],
            ],
            [
              [-117.01, 32.52],
              [-117.011, 32.52],
            ], // ~830 m gap
          ]),
          line(1, [
            [-117.0, 32.53],
            [-117.001, 32.53],
          ]), // duplicate id
        ],
      },
      { retrievedAt: AT },
    );
    const res = validateCandidates(candidates, { bounds: WIDE });
    expect(res.features.map((f) => f.properties.routeId)).toEqual(['osm-route-1']);
    expect(res.skipped.map((s) => [s.routeId, s.reason])).toEqual([
      ['osm-route-2', 'OUT_OF_BOUNDS'],
      ['osm-route-3', 'DISCONNECTED_GEOMETRY'],
      ['osm-route-1', 'DUPLICATE_ROUTE_ID'],
    ]);
  });

  it('warns about stops far from the line and repeated stops, and keeps the route', () => {
    const rel: OverpassElement = {
      ...line(5, [
        [-117.0, 32.51],
        [-117.01, 32.51],
      ]),
    };
    const members = [
      ...(rel.members ?? []),
      { type: 'node' as const, ref: 1, role: 'stop', lon: -117.005, lat: 32.51 },
      { type: 'node' as const, ref: 1, role: 'stop', lon: -117.005, lat: 32.51 },
      { type: 'node' as const, ref: 2, role: 'stop', lon: -117.005, lat: 32.52 }, // ~1.1 km off
    ];
    const { candidates } = normalizeOverpass(
      { elements: [{ ...rel, members }] },
      { retrievedAt: AT },
    );
    const res = validateCandidates(candidates, { bounds: WIDE });
    expect(res.features).toHaveLength(1);
    expect(res.warnings.map((w) => w.code).sort()).toEqual([
      'DUPLICATE_STOP',
      'STOP_FAR_FROM_LINE',
    ]);
  });
});

describe('recorded fixture (2 SITT bus relations inside Zona Río, derived from committed OSM data)', () => {
  it('has a matching checksum and an ODbL attribution file', () => {
    const sums = readFileSync(join(FIXTURE_DIR, 'SHA256SUMS'), 'utf8');
    const hash = createHash('sha256').update(fixtureText).digest('hex');
    expect(sums).toContain(`${hash}  overpass-routes.json`);
    expect(readFileSync(join(FIXTURE_DIR, 'ATTRIBUTION.md'), 'utf8')).toContain(
      '© OpenStreetMap contributors',
    );
  });

  it('normalizes to two routes with ordered stops and provenance', () => {
    const { collection, report } = processOverpass(fixture, {
      bbox: FIXTURE_BBOX,
      retrievedAt: AT,
      validation: PARTIAL_FIXTURE,
    });
    expect(collection.features.map((f) => f.properties.routeId).sort()).toEqual([
      'osm-route-8903260',
      'osm-route-8903261',
    ]);
    const t102 = collection.features.find((f) => f.properties.ref === 'T102');
    expect(t102?.properties).toMatchObject({
      name: 'SITT T102',
      operator: 'Sistema Integral de Transporte de Tijuana',
      provenance: {
        source: 'osm',
        license: 'ODbL',
        attribution: '© OpenStreetMap contributors',
        retrievedAt: AT,
      },
    });
    expect(t102?.properties.stops.map((s) => s.sequence)).toEqual(
      t102?.properties.stops.map((_, i) => i),
    );
    for (const [lon, lat] of t102?.geometry.coordinates ?? []) {
      // [lon, lat] order: Tijuana longitudes are about -117, latitudes about 32.5.
      expect(lon).toBeLessThan(-116);
      expect(lat).toBeGreaterThan(32);
    }
    expect(report.routesFound).toBe(report.routesAccepted + report.routesSkipped.length);
  });

  it('is deterministic: the same input gives byte-identical output', () => {
    const a = processOverpass(fixture, {
      bbox: FIXTURE_BBOX,
      retrievedAt: AT,
      validation: PARTIAL_FIXTURE,
    });
    const b = processOverpass(fixture, {
      bbox: FIXTURE_BBOX,
      retrievedAt: AT,
      validation: PARTIAL_FIXTURE,
    });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('flows through the injected HTTP client end to end without the live network', async () => {
    const res = await importTransitRoutes(() => Promise.resolve(ok(fixtureText)), {
      bbox: FIXTURE_BBOX,
      retrievedAt: AT,
      validation: PARTIAL_FIXTURE,
    });
    expect(res.report.routesFound).toBe(2);
    const md = renderReportMarkdown(res.report);
    expect(md).toContain('© OpenStreetMap contributors');
    expect(md).toContain('Routes found: 2');
  });

  it('rejects the partial routes at the default gap limit and says why', () => {
    const { report, collection } = processOverpass(fixture, {
      bbox: FIXTURE_BBOX,
      retrievedAt: AT,
    });
    expect(collection.features).toHaveLength(0);
    expect(report.skippedByReason).toEqual({ DISCONNECTED_GEOMETRY: 2 });
  });

  it('reports a route that crosses the bounds as skipped, not dropped', () => {
    const tiny: BBox = [-117.0282, 32.5173, -117.02, 32.52];
    const { report, collection } = processOverpass(fixture, { bbox: tiny, retrievedAt: AT });
    expect(collection.features).toHaveLength(0);
    expect(report.routesSkipped.map((s) => s.reason)).toEqual(['OUT_OF_BOUNDS', 'OUT_OF_BOUNDS']);
  });
});
