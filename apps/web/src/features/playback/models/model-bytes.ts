// Sizes of the shipped GLB files, from `assets/models.manifest.json` (bytes on disk, checked against
// the files by `assets-licences.test.ts`). The Loading_Overlay (Requirement 26) uses them as the
// totals of its byte progress, so the bar is a share of real bytes and never a timer.
import { VEHICLE_MODELS, type PersonData } from '@simtj/playback';
import { DOG_MODEL_FILE } from './model-urls';

const manifests = import.meta.glob<{ files: ReadonlyArray<{ file: string; bytes: number }> }>(
  '../assets/models.manifest.json',
  { import: 'default', eager: true },
);

function sizes(): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  for (const manifest of Object.values(manifests)) {
    for (const f of manifest.files) map.set(f.file, f.bytes);
  }
  return map;
}

const SIZES = sizes();

export type ModelFolder = 'vehicles' | 'people' | 'animals';

/** Bytes of `<folder>/<file>`, or `null` when the manifest does not list it. */
export function modelBytes(folder: ModelFolder, file: string): number | null {
  return SIZES.get(`${folder}/${file}`) ?? null;
}

/** Bytes received and expected by a model load; `totalBytes` is `null` when any file has no size. */
export interface ModelBytes {
  loadedBytes: number;
  totalBytes: number | null;
}

/**
 * Tracks the bytes of several files. `start` registers a file once with its size, `update` records
 * bytes received (clamped to the size), and `finish` marks the file complete. `snapshot` is what
 * the overlay shows.
 */
export function createByteTracker(onChange: (b: ModelBytes) => void): {
  start(key: string, bytes: number | null): void;
  update(key: string, loadedBytes: number): void;
  finish(key: string): void;
  snapshot(): ModelBytes;
} {
  const files = new Map<string, { total: number | null; loaded: number }>();
  const snapshot = (): ModelBytes => {
    let loaded = 0;
    let total: number | null = 0;
    for (const f of files.values()) {
      loaded += f.loaded;
      total = total === null || f.total === null ? null : total + f.total;
    }
    return { loadedBytes: loaded, totalBytes: total };
  };
  return {
    start(key, bytes) {
      if (files.has(key)) return;
      files.set(key, { total: bytes, loaded: 0 });
      onChange(snapshot());
    },
    update(key, loadedBytes) {
      const f = files.get(key);
      if (f === undefined || !Number.isFinite(loadedBytes)) return;
      const next = f.total === null ? loadedBytes : Math.min(loadedBytes, f.total);
      if (next <= f.loaded) return;
      f.loaded = next;
      onChange(snapshot());
    },
    finish(key) {
      const f = files.get(key);
      if (f === undefined) return;
      f.loaded = f.total ?? f.loaded;
      onChange(snapshot());
    },
    snapshot,
  };
}

function sumBytes(entries: ReadonlyArray<[ModelFolder, string]>): number | null {
  let total = 0;
  for (const [folder, file] of new Map(entries.map((e) => [`${e[0]}/${e[1]}`, e])).values()) {
    const bytes = modelBytes(folder, file);
    if (bytes === null) return null;
    total += bytes;
  }
  return total;
}

/** Bytes of every vehicle file the library loads (a file shared by two models counts once). */
export const vehicleLibraryBytes = (): number | null =>
  sumBytes(VEHICLE_MODELS.map((m): [ModelFolder, string] => ['vehicles', m.file]));

/** Bytes of the people of a run's subset, plus the dog when a Dog_Walker is in the plan. */
export const peopleLibraryBytes = (
  people: readonly Pick<PersonData, 'file'>[],
  withDog: boolean,
): number | null =>
  sumBytes([
    ...people.map((p): [ModelFolder, string] => ['people', p.file]),
    ...(withDog ? [['animals', DOG_MODEL_FILE] as [ModelFolder, string]] : []),
  ]);
