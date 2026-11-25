// Property tests for the KML adapter. No spec exists yet; labeled like the OSM properties.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { processKml, type BBox } from './index.js';

const AT = '2026-11-22T19:56:00.000Z';
const BOUNDS: BBox = [-117.1, 32.45, -117.0, 32.55];
const LATTICE = 100_000;
// Slightly wider than BOUNDS so some lines fall outside.
const lon = fc.integer({ min: -11_715_000, max: -11_695_000 }).map((v) => v / LATTICE);
const lat = fc.integer({ min: 3_242_000, max: 3_258_000 }).map((v) => v / LATTICE);
const point = fc.tuple(lon, lat, fc.integer({ min: 0, max: 900 }));
const folderName = fc.constantFrom('Azul y Blanco', 'Taxis ', 'Calafias Rojas', 'Otros');

const kmlOf = (
  folders: ReadonlyArray<{
    name: string;
    lines: ReadonlyArray<ReadonlyArray<readonly [number, number, number]>>;
  }>,
): string =>
  `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>T</name>${folders
    .map(
      (f) =>
        `<Folder><name>${f.name}</name>${f.lines
          .map(
            (l, i) =>
              `<Placemark><name>r${String(i)}</name><LineString><coordinates>${l
                .map(([x, y, z]) => `${String(x)},${String(y)},${String(z)}`)
                .join(' ')}</coordinates></LineString></Placemark>`,
          )
          .join('')}</Folder>`,
    )
    .join('')}</Document></kml>`;

const folders = fc.array(
  fc.record({
    name: folderName,
    lines: fc.array(fc.array(point, { minLength: 1, maxLength: 8 }), { maxLength: 5 }),
  }),
  { maxLength: 5 },
);

describe('kml adapter properties', () => {
  it('Property K1: every placemark is accepted or skipped, ids are unique and stable by document order, accepted lines are in bounds with altitude dropped. Validates: transit-import KML slice, failures reported not dropped', () => {
    fc.assert(
      fc.property(folders, (fs) => {
        const bytes = new TextEncoder().encode(kmlOf(fs));
        const a = processKml(bytes, { retrievedAt: AT, mapId: 'm', bbox: BOUNDS });
        const total = fs.reduce((n, f) => n + f.lines.length, 0);
        expect(a.report.routesFound).toBe(total);
        expect(a.routes.features.length + a.report.routesSkipped.length).toBe(total);
        const ids = [
          ...a.routes.features.map((f) => f.properties.routeId),
          ...a.report.routesSkipped.map((s) => s.routeId),
        ];
        expect(new Set(ids).size).toBe(ids.length);
        const expected = fs.flatMap((f, fi) =>
          f.lines.map((_, pi) => `kml-m-${String(fi)}-${String(pi)}`),
        );
        expect([...ids].sort()).toEqual([...expected].sort());
        for (const f of a.routes.features) {
          for (const c of f.geometry.coordinates) {
            expect(c).toHaveLength(2);
            expect(c[0]).toBeGreaterThanOrEqual(BOUNDS[0]);
            expect(c[0]).toBeLessThanOrEqual(BOUNDS[2]);
            expect(c[1]).toBeGreaterThanOrEqual(BOUNDS[1]);
            expect(c[1]).toBeLessThanOrEqual(BOUNDS[3]);
          }
          const op = f.properties.operator;
          expect(f.properties.mode).toBe(
            op === 'Taxis' || op?.startsWith('Calafias') ? 'share_taxi' : 'bus',
          );
        }
        const b = processKml(bytes, { retrievedAt: AT, mapId: 'm', bbox: BOUNDS });
        expect(JSON.stringify(b)).toBe(JSON.stringify(a));
      }),
    );
  });

  it('Property K2: any description yields plain text with no tags or image URLs, and the parser never throws on it. Validates: transit-import KML slice, description sanitizing', () => {
    const piece = fc.constantFrom(
      '<img src="https://x.invalid/a.png" />',
      '<br>',
      '<b>',
      '</b>',
      'Horario: 5am',
      'Tarifa: $9',
      '&amp;',
      '&lt;i&gt;',
      'texto',
      ' ',
    );
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 12 }), (parts) => {
        const cdata = parts.join('');
        const xml = `<kml><Document><Folder><name>F</name><Placemark><name>n</name><description><![CDATA[${cdata}]]></description><LineString><coordinates>-117.05,32.5 -117.05,32.51</coordinates></LineString></Placemark></Folder></Document></kml>`;
        const { routes } = processKml(new TextEncoder().encode(xml), {
          retrievedAt: AT,
          mapId: 'm',
        });
        const d = routes.features[0]?.properties.description ?? '';
        expect(d).not.toMatch(/<[a-z/]/i);
        expect(d).not.toContain('x.invalid');
      }),
    );
  });
});
