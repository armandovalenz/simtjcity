// CLI for transit-import. Node-only.
//
//   node dist/tools/transit-import/run.js --fixture <overpass.json> --out <dir> [--bbox w,s,e,n]
//       offline: reads a saved Overpass response, makes no network request
//   node dist/tools/transit-import/run.js --live --out <dir> [--bbox w,s,e,n]
//       one polite Overpass request (descriptive User-Agent, timeout, bounded retries)
//   node dist/tools/transit-import/run.js --kml <file.kmz|.kml> --map-id <mid> --out <dir> [--bbox w,s,e,n]
//       offline: reads a Google My Maps KML export; makes no network request. Writes routes.geojson,
//       terminals.geojson, report.json and report.md. Keep <dir> out of git: the publisher states no license.
//
// OSM modes write routes.geojson, coverage-report.json and coverage-report.md into <dir>.
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MAX_KML_BYTES,
  importTransitRoutes,
  processKml,
  processOverpass,
  renderKmlReportMarkdown,
} from './index.js';
import { renderReportMarkdown } from './report.js';
import type { HttpClient } from './overpass.js';
import type { BBox, OverpassResponse } from './types.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const fetchClient: HttpClient = async (req) => {
  const res = await fetch(req.url, {
    method: req.method,
    headers: { ...req.headers },
    body: req.body,
    signal: AbortSignal.timeout(req.timeoutMs),
  });
  return {
    status: res.status,
    headers: Object.fromEntries(res.headers.entries()),
    text: await res.text(),
  };
};

async function main(): Promise<void> {
  const out = arg('out');
  if (!out) throw new Error('--out <dir> is required');
  const bboxArg = arg('bbox');
  const bbox = bboxArg ? (bboxArg.split(',').map(Number) as unknown as BBox) : undefined;
  const retrievedAt = new Date().toISOString();
  const base = bbox ? { bbox, retrievedAt } : { retrievedAt };
  const kmlPath = arg('kml');
  if (kmlPath) {
    const mapId = arg('map-id');
    if (!mapId) throw new Error('--map-id <mid> is required with --kml');
    const stat = statSync(kmlPath);
    if (stat.size > MAX_KML_BYTES) throw new Error(`file exceeds ${String(MAX_KML_BYTES)} bytes`);
    const kml = processKml(readFileSync(kmlPath), {
      mapId,
      retrievedAt: stat.mtime.toISOString(),
      ...(bbox ? { bbox } : {}),
    });
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'routes.geojson'), `${JSON.stringify(kml.routes)}\n`);
    writeFileSync(join(out, 'terminals.geojson'), `${JSON.stringify(kml.terminals)}\n`);
    writeFileSync(join(out, 'report.json'), `${JSON.stringify(kml.report, null, 2)}\n`);
    writeFileSync(join(out, 'report.md'), renderKmlReportMarkdown(kml.report));
    process.stdout.write(`${JSON.stringify(kml.report, null, 2)}\n`);
    return;
  }
  const fixture = arg('fixture');
  let result;
  if (fixture) {
    const response = JSON.parse(readFileSync(fixture, 'utf8')) as OverpassResponse;
    result = processOverpass(response, base);
  } else if (process.argv.includes('--live')) {
    result = await importTransitRoutes(fetchClient, base);
  } else {
    throw new Error('pass --fixture <file> or --live');
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'routes.geojson'), `${JSON.stringify(result.collection)}\n`);
  writeFileSync(join(out, 'coverage-report.json'), `${JSON.stringify(result.report, null, 2)}\n`);
  writeFileSync(join(out, 'coverage-report.md'), renderReportMarkdown(result.report));
  process.stdout.write(`${JSON.stringify(result.report, null, 2)}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
