// The worker's steps as a plain function, so the worker file stays a thin shell and the same code
// runs in a test and in a browser test against the real worker scope (Requirement 4.4). Size check
// before `JSON.parse`, contract validation, revision check, then `buildScene`.
import { MAX_NETWORK_GEOMETRY_BYTES, parseContract } from '@simtj/contracts';
import { buildScene } from '@simtj/playback';
import type {
  GeometryFailureReason,
  GeometryRequest,
  GeometryResponse,
  HeadRef,
} from './geometry-protocol';

export function processGeometry(request: GeometryRequest, now: () => number): GeometryResponse {
  const fail = (reason: GeometryFailureReason): GeometryResponse => ({
    id: request.id,
    ok: false,
    reason,
  });
  if (request.bytes.byteLength > MAX_NETWORK_GEOMETRY_BYTES) return fail('TOO_LARGE');
  const parseStart = now();
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(request.bytes));
  } catch {
    return fail('NOT_JSON');
  }
  const parsed = parseContract('NetworkGeometry', json);
  const parseMs = now() - parseStart;
  if (!parsed.ok) return fail('CONTRACT');
  const geometry = parsed.value;
  if (geometry.networkRevisionId !== request.networkRevisionId) return fail('REVISION_MISMATCH');
  const buildStart = now();
  const scene = buildScene(geometry);
  const known = new Set<string>();
  for (const j of geometry.junctions) if (j.tlsId !== null) known.add(j.tlsId);
  for (const c of geometry.connections) if (c.tlsId !== null) known.add(c.tlsId);
  const headRefs: HeadRef[] = scene.heads.features.map((f) => ({
    headId: f.id,
    tlsId: String(f.properties['tlsId']),
    tlsLinkIndex: Number(f.properties['tlsLinkIndex']),
  }));
  const response: GeometryResponse = {
    id: request.id,
    ok: true,
    surfaces: JSON.stringify(scene.surfaces),
    markings: JSON.stringify(scene.markings),
    arrows: JSON.stringify(scene.arrows),
    heads: JSON.stringify(scene.heads),
    counts: scene.counts,
    headRefs,
    knownTlsIds: [...known],
    parseMs,
    buildMs: 0,
  };
  return { ...response, buildMs: now() - buildStart };
}
