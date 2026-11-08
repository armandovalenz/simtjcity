import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseContract } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { ZONA_RIO_FIXTURE_DIR } from '../fixtures.js';
import { buildFromFixtureDir, ZONE_SET_REVISION_ID } from './zona-rio-zones.js';

const committed = (name: string): string =>
  readFileSync(join(ZONA_RIO_FIXTURE_DIR, 'zones', name), 'utf8');

describe('zona-rio-zones generator (task 9.3)', () => {
  const files = buildFromFixtureDir(ZONA_RIO_FIXTURE_DIR);

  it('regenerates the committed zone set byte-for-byte', () => {
    for (const [name, text] of Object.entries(files)) {
      expect(text, name).toBe(committed(name));
    }
  });

  it('has 2 internal and the 3 named surrounding zones, each with gateway edges', () => {
    const parsed = parseContract('ZoneSet', JSON.parse(files['zones.geojson']));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const zones = parsed.value.features.map((f) => f.properties);
    expect(zones.filter((z) => z.kind === 'INTERNAL')).toHaveLength(2);
    const surrounding = zones.filter((z) => z.kind === 'SURROUNDING');
    expect(surrounding.map((z) => z.name).sort()).toEqual([
      'Otay',
      'San Ysidro / El Chaparral border crossing',
      'Zona Centro',
    ]);
    for (const zone of surrounding) expect(zone.gatewayEdgeIds.length).toBeGreaterThan(0);
  });

  it('writes a manifest with the fixed revision id and a null parent', () => {
    const parsed = parseContract('ZoneSetManifest', JSON.parse(files['manifest.json']));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.zoneSetRevisionId).toBe(ZONE_SET_REVISION_ID);
    expect(parsed.value.parentZoneSetRevisionId).toBeNull();
  });
});
