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
  SignalRef,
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
  const signals = buildSignalRefs(geometry.junctions, scene.heads.features);
  const response: GeometryResponse = {
    id: request.id,
    ok: true,
    surfaces: JSON.stringify(scene.surfaces),
    markings: JSON.stringify(scene.markings),
    arrows: JSON.stringify(scene.arrows),
    heads: JSON.stringify(scene.heads),
    counts: scene.counts,
    headRefs,
    signals,
    knownTlsIds: [...known],
    parseMs,
    buildMs: 0,
  };
  return { ...response, buildMs: now() - buildStart };
}

interface HeadFeatureLike {
  properties: Record<string, unknown>;
  geometry: { coordinates: readonly unknown[] } | { type: string; coordinates?: unknown };
}

/** One entry per signal that has a position: a controlled junction or, failing that, a head. */
function buildSignalRefs(
  junctions: readonly { junctionId: string; tlsId: string | null; position: readonly number[] }[],
  heads: readonly HeadFeatureLike[],
): SignalRef[] {
  const byTls = new Map<string, SignalRef>();
  for (const j of junctions) {
    if (j.tlsId === null) continue;
    const existing = byTls.get(j.tlsId);
    if (existing === undefined) {
      byTls.set(j.tlsId, {
        tlsId: j.tlsId,
        junctionIds: [j.junctionId],
        position: [j.position[0] as number, j.position[1] as number],
        linkCount: null,
      });
    } else {
      existing.junctionIds.push(j.junctionId);
    }
  }
  const counts = new Map<string, number>();
  for (const h of heads) {
    const tlsId = String(h.properties['tlsId']);
    counts.set(tlsId, (counts.get(tlsId) ?? 0) + 1);
    const c = h.geometry.coordinates;
    if (
      !byTls.has(tlsId) &&
      Array.isArray(c) &&
      typeof c[0] === 'number' &&
      typeof c[1] === 'number'
    ) {
      byTls.set(tlsId, { tlsId, junctionIds: [], position: [c[0], c[1]], linkCount: null });
    }
  }
  for (const [tlsId, ref] of byTls) ref.linkCount = counts.get(tlsId) ?? null;
  return [...byTls.values()];
}
