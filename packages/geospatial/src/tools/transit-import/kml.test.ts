import { readFileSync } from 'node:fs';
import { crc32, deflateRawSync } from 'node:zlib';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GeoValidationError } from '../../errors.js';
import { ZONA_RIO_FIXTURE_DIR } from '../../fixtures.js';
import {
  DEFAULT_BORDER_REGION_BBOX,
  KML_MODE_ASSUMPTION,
  MAX_KML_BYTES,
  extractDescriptionFields,
  extractKmlFromKmz,
  htmlToText,
  modeForFolder,
  normalizeKmlText,
  parseKmlCoordinates,
  processKml,
  readKmlBytes,
  renderKmlReportMarkdown,
} from './index.js';

const FIXTURE = join(ZONA_RIO_FIXTURE_DIR, '..', 'transit-import', 'synthetic-map.kml');
const kmlText = readFileSync(FIXTURE, 'utf8');
const kmlBytes = new TextEncoder().encode(kmlText);
const AT = '2026-11-22T19:56:00.000Z';
const MID = 'synthmid';
const OPTS = { retrievedAt: AT, mapId: MID } as const;

/** Builds a single-entry zip in memory. Test helper only. */
export function makeZip(
  name: string,
  data: Uint8Array,
  method: 0 | 8 = 8,
  overrides: { crc?: number; size?: number } = {},
): Uint8Array {
  const payload = method === 8 ? deflateRawSync(data) : data;
  const nm = new TextEncoder().encode(name);
  const crc = overrides.crc ?? crc32(data);
  const size = overrides.size ?? data.length;
  const local = Buffer.alloc(30 + nm.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(method, 8);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(payload.length, 18);
  local.writeUInt32LE(size, 22);
  local.writeUInt16LE(nm.length, 26);
  nm.forEach((b, i) => local.writeUInt8(b, 30 + i));
  const cen = Buffer.alloc(46 + nm.length);
  cen.writeUInt32LE(0x02014b50, 0);
  cen.writeUInt16LE(20, 4);
  cen.writeUInt16LE(20, 6);
  cen.writeUInt16LE(method, 10);
  cen.writeUInt32LE(crc, 16);
  cen.writeUInt32LE(payload.length, 20);
  cen.writeUInt32LE(size, 24);
  cen.writeUInt16LE(nm.length, 28);
  nm.forEach((b, i) => cen.writeUInt8(b, 46 + i));
  const cdOffset = local.length + payload.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cen.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return new Uint8Array(Buffer.concat([local, payload, cen, eocd]));
}

describe('kml adapter', () => {
  it('normalizes the synthetic map: ids, operators, modes, geometry, provenance', () => {
    const r = normalizeKmlText(kmlText, OPTS);
    const ids = r.candidates.map((c) => c.feature.properties.routeId);
    expect(ids).toEqual([
      'kml-synthmid-0-0',
      'kml-synthmid-0-1',
      'kml-synthmid-0-2',
      'kml-synthmid-1-0',
      'kml-synthmid-2-0',
      'kml-synthmid-3-2',
    ]);
    const a1 = r.candidates[0]?.feature;
    expect(a1?.geometry.coordinates).toEqual([
      [-117.01, 32.5],
      [-117.01, 32.51],
      [-117.0, 32.51],
    ]);
    expect(a1?.properties).toMatchObject({
      name: 'A1: Demo Uno',
      operator: 'Azul y Blanco',
      mode: 'bus',
      direction: null,
      stops: [],
      scheduleText: '5am-10pm',
      fareText: 'Tarifa: $10.00 M.N Estudiantes: $5.00',
      destinationsText: 'Alfa, Beta & Gamma',
      provenance: {
        source: 'google-my-maps-kml',
        title: 'Synthetic Transit Map',
        mapId: MID,
        retrievedAt: AT,
        license: 'not stated by publisher; published publicly by Ruta 664',
        attribution:
          'Ruta 664 (https://ruta664.wordpress.com/), mapa "Transporte Público Tijuana" en Google My Maps',
        note: 'data may be outdated (publisher last updated ~2021)',
      },
    });
    expect(r.candidates[3]?.feature.properties).toMatchObject({
      operator: 'Taxis',
      mode: 'share_taxi',
    });
    expect(r.candidates[4]?.feature.properties).toMatchObject({
      operator: 'Calafias Rojas',
      mode: 'share_taxi',
    });
    expect(r.warnings.map((w) => w.code).sort()).toEqual([
      'DUPLICATE_CONSECUTIVE_POINTS',
      'DUPLICATE_CONSECUTIVE_POINTS',
      'RING_CLOSED',
    ]);
  });

  it('strips HTML and image URLs from descriptions, including entity-escaped HTML', () => {
    const r = normalizeKmlText(kmlText, OPTS);
    const [a1, a2, a3] = r.candidates.map((c) => c.feature.properties);
    expect(a1?.description).not.toMatch(/img|example\.invalid|<|>/);
    expect(a1?.description).toBe(
      'Horario: 5am-10pm Tarifa: $10.00 M.N Estudiantes: $5.00\nDestinos: Alfa, Beta & Gamma',
    );
    expect(a2?.description).toBe('Tarifa normal: $12.00 Estudiantes: $6.00');
    expect(a3?.description).toBe('Horario: 6am-9pm');
    expect(a3?.scheduleText).toBe('6am-9pm');
  });

  it('turns polygons into terminals with a centroid, closing open rings with a warning', () => {
    const r = normalizeKmlText(kmlText, OPTS);
    expect(r.terminals.map((t) => t.properties.terminalId)).toEqual([
      'kml-synthmid-3-0',
      'kml-synthmid-3-1',
    ]);
    const [c1, c2] = r.terminals.map((t) => t.properties.centroid);
    expect(c1?.[0]).toBeCloseTo(-116.999, 6);
    expect(c1?.[1]).toBeCloseTo(32.501, 6);
    expect(c2?.[0]).toBeCloseTo(-117.009, 6);
    const ring = r.terminals[1]?.geometry.coordinates[0] ?? [];
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(r.terminals[0]?.properties.operator).toBe('Otros');
  });

  it('reports invalid, degenerate and unsupported placemarks with stable reasons', () => {
    const r = normalizeKmlText(kmlText, OPTS);
    expect(r.skipped).toEqual([
      expect.objectContaining({ routeId: 'kml-synthmid-3-3', reason: 'INVALID_COORDINATE' }),
      expect.objectContaining({ routeId: 'kml-synthmid-3-4', reason: 'GEOMETRY_TOO_SHORT' }),
      expect.objectContaining({ routeId: 'kml-synthmid-3-5', reason: 'UNSUPPORTED_GEOMETRY' }),
    ]);
  });

  it('runs the full pipeline: out-of-bounds is reported, accounting adds up, no stops warning', () => {
    const { routes, terminals, report } = processKml(kmlBytes, OPTS);
    expect(routes.features).toHaveLength(5);
    expect(terminals.features).toHaveLength(2);
    expect(report.routesFound).toBe(routes.features.length + report.routesSkipped.length);
    expect(report.skippedByReason).toEqual({
      INVALID_COORDINATE: 1,
      GEOMETRY_TOO_SHORT: 1,
      UNSUPPORTED_GEOMETRY: 1,
      OUT_OF_BOUNDS: 1,
    });
    expect(report.routesSkipped.find((s) => s.reason === 'OUT_OF_BOUNDS')?.routeId).toBe(
      'kml-synthmid-3-2',
    );
    expect(report.warningsByCode).not.toHaveProperty('NO_STOPS');
    expect(report.byOperator['Azul y Blanco']).toMatchObject({ routes: 3, modes: ['bus'] });
    expect(report.routeNamesByOperator['Azul y Blanco']).toEqual([
      'A1: Demo Uno',
      'A2: Demo Dos',
      'A3: Entity escaped',
    ]);
    expect(report.assumptions).toContain(KML_MODE_ASSUMPTION);
    expect(report.source).toMatchObject({ source: 'google-my-maps-kml' });
    expect(report.totalKm).toBeGreaterThan(0);
    expect(renderKmlReportMarkdown(report)).toContain(
      'License: not stated by publisher; published publicly by Ruta 664',
    );
  });

  it('reports terminals outside the bounds instead of dropping them', () => {
    const { terminals, report } = processKml(kmlBytes, {
      ...OPTS,
      bbox: [-117.5, 32.0, -117.3, 32.1],
    });
    expect(terminals.features.map((t) => t.properties.terminalId)).toEqual([]);
    expect(report.terminals.found).toBe(2);
    expect(report.terminals.skipped).toHaveLength(2);
    expect(report.terminals.skipped.every((s) => s.reason === 'OUT_OF_BOUNDS')).toBe(true);
  });

  it('is deterministic', () => {
    expect(JSON.stringify(processKml(kmlBytes, OPTS))).toBe(
      JSON.stringify(processKml(kmlBytes, OPTS)),
    );
  });

  it('keeps the default bbox over Tijuana, Rosarito, Tecate and La Rumorosa', () => {
    const [w, s, e, n] = DEFAULT_BORDER_REGION_BBOX;
    for (const [lon, lat] of [
      [-117.03, 32.52], // Tijuana
      [-117.06, 32.33], // Rosarito
      [-116.63, 32.57], // Tecate
      [-116.07, 32.55], // La Rumorosa
    ] as const) {
      expect(lon >= w && lon <= e && lat >= s && lat <= n).toBe(true);
    }
  });
});

describe('kml helpers', () => {
  it.each([
    ['Taxis ', 'share_taxi'],
    ['Calafias Rojas', 'share_taxi'],
    ['  CALAFIAS blancas', 'share_taxi'],
    ['Camiones UNTIMA', 'bus'],
    ['Altisa (Incluye Camión Naranja)', 'bus'],
    [null, 'bus'],
  ] as const)('modeForFolder(%j) = %s', (name, mode) => {
    expect(modeForFolder(name)).toBe(mode);
  });

  it('parses lon,lat[,alt] and rejects malformed tokens with a named reason', () => {
    expect(parseKmlCoordinates('-117.1,32.5,0 -117.2,32.6')).toEqual({
      ok: true,
      coords: [
        [-117.1, 32.5],
        [-117.2, 32.6],
      ],
    });
    for (const bad of [
      '1',
      'a,b',
      '1,2,3,4',
      '200,10',
      '10,91',
      'NaN,1',
      'Infinity,1',
      '1e999,1',
    ]) {
      expect(parseKmlCoordinates(bad).ok).toBe(false);
    }
  });

  it('extracts raw fare, schedule and destination text without inventing numbers', () => {
    expect(extractDescriptionFields('Oficinas Tel: 01 664')).toEqual({
      scheduleText: null,
      fareText: null,
      destinationsText: null,
    });
    expect(extractDescriptionFields('Destino: El Dorado-Pípila-5y10').destinationsText).toBe(
      'El Dorado-Pípila-5y10',
    );
    expect(htmlToText('a&nbsp;b<br/><br>c<script>x()</script>')).toBe('a b\nc');
  });
});

describe('kml input safety', () => {
  it('rejects DOCTYPE and ENTITY declarations', () => {
    const evil = `<?xml version="1.0"?><!DOCTYPE kml [<!ENTITY x "boom">]><kml><Document><name>&x;</name></Document></kml>`;
    expect(() => normalizeKmlText(evil, OPTS)).toThrow(GeoValidationError);
    expect(() => normalizeKmlText(evil, OPTS)).toThrow(/DOCTYPE or ENTITY/);
  });

  it('rejects malformed XML and a missing kml root', () => {
    expect(() => normalizeKmlText('<kml><Document></kml>', OPTS)).toThrow(/not well-formed/);
    expect(() => normalizeKmlText('<other/>', OPTS)).toThrow(/missing <kml>/);
  });

  it('rejects a file larger than 20 MB before parsing', () => {
    expect(() => readKmlBytes(new Uint8Array(MAX_KML_BYTES + 1))).toThrow(/limit is/);
  });
});

describe('kmz reader', () => {
  it('reads a deflated and a stored doc.kml, and detects zip by signature', () => {
    for (const method of [8, 0] as const) {
      const zip = makeZip('doc.kml', kmlBytes, method);
      expect(extractKmlFromKmz(zip)).toBe(kmlText);
      expect(processKml(zip, OPTS).routes.features).toHaveLength(5);
    }
  });

  it('accepts a single differently named .kml entry', () => {
    expect(extractKmlFromKmz(makeZip('map.kml', kmlBytes))).toBe(kmlText);
  });

  it('rejects non-zip, wrong entry names, bad CRC, size mismatch and oversize entries', () => {
    expect(() => extractKmlFromKmz(new Uint8Array([1, 2, 3, 4, 5]))).toThrow(/not a zip/);
    expect(() => extractKmlFromKmz(makeZip('readme.txt', kmlBytes))).toThrow(/doc\.kml/);
    expect(() => extractKmlFromKmz(makeZip('doc.kml', kmlBytes, 8, { crc: 1 }))).toThrow(/CRC/);
    expect(() => extractKmlFromKmz(makeZip('doc.kml', kmlBytes, 8, { size: 5 }))).toThrow(
      /inflated within|size mismatch/,
    );
    expect(() => extractKmlFromKmz(makeZip('doc.kml', kmlBytes), 100)).toThrow(/limit is/);
  });
});
