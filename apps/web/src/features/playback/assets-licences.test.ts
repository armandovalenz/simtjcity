// ADR-014 licence gate (Requirement 24.10, 25.10): every shipped GLB is listed in assets/LICENSES.md
// with a CC0 licence and an evidence file that exists, `models.manifest.json` matches the bytes on
// disk, and no file is shipped that the catalogues do not draw.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PEOPLE, VEHICLE_MODELS } from '@simtj/playback';
import { describe, expect, it } from 'vitest';
import { DOG_MODEL_FILE } from './models/model-urls';

const ASSETS = join(__dirname, 'assets');
const shipped = ['vehicles', 'people', 'animals'].flatMap((dir) =>
  readdirSync(join(ASSETS, dir))
    .filter((f) => f.endsWith('.glb'))
    .map((f) => `${dir}/${f}`),
);
const licences = readFileSync(join(ASSETS, 'LICENSES.md'), 'utf8');
const manifest = JSON.parse(readFileSync(join(ASSETS, 'models.manifest.json'), 'utf8')) as {
  files: Array<{ file: string; bytes: number; sha256: string }>;
};

describe('shipped 3D models', () => {
  it('lists every shipped GLB once in LICENSES.md as CC0 with existing evidence', () => {
    expect(shipped.length).toBe(58);
    for (const file of shipped) {
      const rows = licences.split('\n').filter((l) => l.startsWith(`| \`${file}\``));
      expect(rows, file).toHaveLength(1);
      const row = rows[0] as string;
      expect(row, file).toContain('CC0 1.0');
      const evidence = [...row.matchAll(/`(licenses\/[^`]+)`/g)].map((m) => m[1] as string);
      expect(evidence.length, file).toBeGreaterThan(0);
      for (const e of evidence) expect(existsSync(join(ASSETS, e)), e).toBe(true);
    }
  });
  it('keeps models.manifest.json equal to the bytes on disk', () => {
    expect(manifest.files.map((f) => f.file).sort()).toEqual([...shipped].sort());
    for (const f of manifest.files) {
      const path = join(ASSETS, f.file);
      expect(statSync(path).size, f.file).toBe(f.bytes);
      expect(createHash('sha256').update(readFileSync(path)).digest('hex'), f.file).toBe(f.sha256);
    }
  });
  it('ships only what the catalogues draw', () => {
    const drawn = new Set([
      ...VEHICLE_MODELS.map((m) => `vehicles/${m.file}`),
      ...PEOPLE.map((p) => `people/${p.file}`),
      `animals/${DOG_MODEL_FILE}`,
    ]);
    expect([...drawn].sort()).toEqual([...shipped].sort());
  });
  it('needs no CSP change: no Draco, meshopt or KTX2 extension in any file', () => {
    for (const file of shipped) {
      const bytes = readFileSync(join(ASSETS, file));
      const length = bytes.readUInt32LE(12);
      const json = JSON.parse(bytes.subarray(20, 20 + length).toString('utf8')) as {
        extensionsUsed?: string[];
      };
      // Draco and meshopt decoders need WebAssembly ('wasm-unsafe-eval'), KTX2 a transcoder worker:
      // all three would need a CSP change, so none may be used.
      for (const ext of json.extensionsUsed ?? []) {
        expect(
          ['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_texture_basisu'],
          file,
        ).not.toContain(ext);
      }
    }
  });
});
