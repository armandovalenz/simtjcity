import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseContract } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { ZONA_RIO_FIXTURE_DIR } from '../fixtures.js';
import { buildFromFixtureDir, DEFAULT_ZONE_SET_REVISION_ID } from './zona-rio-default-zones.js';

const committed = (name: string): string =>
  readFileSync(join(ZONA_RIO_FIXTURE_DIR, 'zones-default', name), 'utf8');
const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

describe('zones-default fixture generator (task 29.3, Requirement 30.20)', () => {
  const files = buildFromFixtureDir(ZONA_RIO_FIXTURE_DIR);

  it('regenerates the committed files byte-for-byte, printing both checksums on a difference', () => {
    for (const [name, text] of Object.entries(files)) {
      const stored = committed(name);
      expect(text === stored, `${name}: regenerated ${sha(text)} committed ${sha(stored)}`).toBe(
        true,
      );
    }
  });

  it('has one Internal_Zone, DEFAULT origin, and the gateway list of the inputs object', () => {
    const set = parseContract('ZoneSet', JSON.parse(files['zones.geojson']));
    expect(set.ok).toBe(true);
    if (!set.ok) return;
    const kinds = set.value.features.map((f) => f.properties.kind);
    expect(kinds.filter((k) => k === 'INTERNAL')).toHaveLength(1);
    const manifest = parseContract('ZoneSetManifest', JSON.parse(files['manifest.json']));
    expect(manifest.ok && manifest.value.origin).toBe('DEFAULT');
    const inputs = parseContract(
      'DefaultDemandInputs',
      JSON.parse(files['default-demand-inputs.json']),
    );
    expect(inputs.ok && inputs.value.zoneSetRevisionId).toBe(DEFAULT_ZONE_SET_REVISION_ID);
    if (inputs.ok) expect(inputs.value.gatewayEdges.length).toBeGreaterThan(0);
  });

  it('SHA256SUMS lists the committed files with their checksums', () => {
    for (const line of committed('SHA256SUMS').trim().split('\n')) {
      const [sum, name] = line.split('  ') as [string, string];
      expect(sha(committed(name)), name).toBe(sum);
    }
  });
});
