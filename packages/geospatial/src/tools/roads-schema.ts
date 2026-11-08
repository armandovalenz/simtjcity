// Generates `schema/roads-feature-collection.schema.json` from `roads.ts` (GP-25).
//
//   node dist/tools/roads-schema.js           write the committed file
//   node dist/tools/roads-schema.js --check   regenerate into a temporary directory and fail on any difference
//
// Output is deterministic: draft 2020-12, keys sorted at every depth, two-space indent, LF,
// trailing newline. Node-only; never imported from the package barrel.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { BaseTransitRouteSchema, RoadsFeatureCollectionSchema } from '../roads.js';

export const SCHEMA_FILE_NAME = 'roads-feature-collection.schema.json';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function toJson(schema: z.ZodType): { [key: string]: Json } {
  const raw = z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    io: 'input',
    unrepresentable: 'throw',
    cycles: 'throw',
    reused: 'inline',
  });
  return JSON.parse(JSON.stringify(raw)) as { [key: string]: Json };
}

function sortKeysDeep(value: Json): Json {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value !== null && typeof value === 'object') {
    const out: { [key: string]: Json } = {};
    for (const key of Object.keys(value).sort()) out[key] = sortKeysDeep(value[key] as Json);
    return out;
  }
  return value;
}

/** The exact bytes of the committed schema file. */
export function renderRoadsSchema(): string {
  const doc = toJson(RoadsFeatureCollectionSchema);
  doc['title'] = 'RoadsFeatureCollection';
  const route = toJson(BaseTransitRouteSchema);
  delete route['$schema'];
  doc['$defs'] = { BaseTransitRoute: route };
  const text = JSON.stringify(sortKeysDeep(doc), null, 2);
  return `${text}\n`;
}

/** `packages/geospatial/schema`, resolved from `dist/tools/` or `src/tools/`. */
export function committedSchemaDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'schema');
}

/** Returns an empty list when the committed file equals a fresh render, else one message. */
export function checkRoadsSchema(committedDir: string = committedSchemaDir()): string[] {
  const tmp = mkdtempSync(join(tmpdir(), 'roads-schema-'));
  try {
    writeFileSync(join(tmp, SCHEMA_FILE_NAME), renderRoadsSchema(), 'utf8');
    const fresh = readFileSync(join(tmp, SCHEMA_FILE_NAME), 'utf8');
    let committed: string;
    try {
      committed = readFileSync(join(committedDir, SCHEMA_FILE_NAME), 'utf8');
    } catch {
      return [`${SCHEMA_FILE_NAME}: missing; run the generator without --check.`];
    }
    return committed === fresh
      ? []
      : [`${SCHEMA_FILE_NAME}: differs from roads.ts; regenerate and commit it.`];
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function main(argv: readonly string[]): number {
  if (argv.includes('--check')) {
    const problems = checkRoadsSchema();
    for (const line of problems) process.stderr.write(`${line}\n`);
    if (problems.length === 0) process.stdout.write(`${SCHEMA_FILE_NAME}: up to date\n`);
    return problems.length === 0 ? 0 : 1;
  }
  const dir = committedSchemaDir();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, SCHEMA_FILE_NAME), renderRoadsSchema(), 'utf8');
  process.stdout.write(`wrote ${join(dir, SCHEMA_FILE_NAME)}\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
