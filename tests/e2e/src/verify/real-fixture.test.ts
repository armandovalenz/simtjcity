import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { verifyManifest } from './manifest-verifier.js';
// REAL SUMO output committed by simulation-agent (sumoVersion has no "-fake" suffix).
// This is NOT a Verified_Run by this suite: no SUMO ran here (no binary). It checks the verifier on real bytes.
const base = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'services', 'simulation', 'fixtures', 'outputs', 'baseline-real');
const outDir = join(base, 'projects', 'prj-fixture-zona-rio', 'runs', 'run-local-42-d6864ce0', 'outputs');
// @req REQ-INTEGRATED-E2E-03
describe('verifyManifest on the committed REAL baseline output', () => {
  const manifest = JSON.parse(readFileSync(join(outDir, 'manifest.json'), 'utf8')) as { artifactChecksums: { s3Key: string }[]; sumoVersion: string };
  const load = (): Map<string, Uint8Array> => {
    const m = new Map<string, Uint8Array>();
    for (const a of manifest.artifactChecksums) m.set(a.s3Key, readFileSync(join(outDir, a.s3Key.split('/').pop() ?? '')));
    return m;
  };
  it('is real (not -fake) and verifies with every checksum matching', () => {
    expect(manifest.sumoVersion.endsWith('-fake')).toBe(false);
    const v = verifyManifest(manifest, load());
    expect(v).toMatchObject({ ok: true, problems: [] });
  });
  it('flags a corrupted artifact as CHECKSUM', () => {
    const arts = load();
    const k = [...arts.keys()][0] ?? '';
    arts.set(k, new Uint8Array([1, 2, 3]));
    const v = verifyManifest(manifest, arts);
    expect(v.ok).toBe(false);
    expect(v.problems).toContainEqual({ kind: 'CHECKSUM', key: k });
  });
});
