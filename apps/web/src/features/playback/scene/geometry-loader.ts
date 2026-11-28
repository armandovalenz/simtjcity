// Geometry loader (Requirements 3 and 4). Presigns the `networkGeometry` artifact through the
// Api_Client, fetches it without credentials, rejects an oversized body before parsing, hands the
// bytes to the worker, and reports one of `ready | absent | invalid | failed`. Presigned URLs are
// local variables: never logged, stored or published (4.6). A separate implementation over the
// shared contract: nothing is imported from the editor (4.8).
import { MAX_NETWORK_GEOMETRY_BYTES, type ContractOf } from '@simtj/contracts';
import type { SceneCounts } from '@simtj/playback';
import type { ApiClient } from '../../../shared/api/api-client';
import type { ClientError } from '../../../shared/api/types';
import type { ClientLogger } from '../../../shared/logging/types';
import { networkArtifact } from '../endpoints';
import { buildPlaybackLog } from '../logging';
import type { GeometryWorkerPort } from './geometry-worker-port';
import type { HeadRef, SignalRef } from './geometry-protocol';

type PresignedArtifact = ContractOf<'PresignedArtifact'>;

export interface GeometryRequestInput {
  projectId: string;
  areaId: string;
  runId: string;
  networkRevisionId: string;
  correlationId: string;
}

export interface GeometryDeps {
  api: ApiClient;
  fetchFn: typeof fetch;
  worker: GeometryWorkerPort;
  logger: ClientLogger;
}

export interface LoadedGeometry {
  surfaces: string;
  markings: string;
  arrows: string;
  heads: string;
  counts: SceneCounts;
  headRefs: readonly HeadRef[];
  signals: readonly SignalRef[];
  knownTlsIds: ReadonlySet<string>;
}

export type GeometryResult =
  | { kind: 'ready'; geometry: LoadedGeometry }
  | { kind: 'absent' }
  | { kind: 'invalid'; correlationId: string }
  | { kind: 'failed'; correlationId: string; error: ClientError | null };

const isNotFound = (error: ClientError): boolean =>
  error.envelope.code === 'NOT_FOUND' || error.status === 404;

export async function loadSceneGeometry(
  d: GeometryDeps,
  r: GeometryRequestInput,
  signal?: AbortSignal,
): Promise<GeometryResult> {
  const base = {
    runId: r.runId,
    projectId: r.projectId,
    networkRevisionId: r.networkRevisionId,
    correlationId: r.correlationId,
  };
  const failed = (error: ClientError | null, httpStatus?: number): GeometryResult => {
    d.logger.log(
      buildPlaybackLog('PLAYBACK_SCENE_GEOMETRY_FAILED', {
        ...base,
        ...(httpStatus === undefined ? {} : { httpStatus }),
      }),
    );
    return { kind: 'failed', correlationId: r.correlationId, error };
  };
  const invalid = (): GeometryResult => {
    d.logger.log(buildPlaybackLog('PLAYBACK_SCENE_GEOMETRY_INVALID', base));
    return { kind: 'invalid', correlationId: r.correlationId };
  };

  const link = await d.api.send<undefined, PresignedArtifact>(networkArtifact, {
    params: {
      projectId: r.projectId,
      areaId: r.areaId,
      networkRevisionId: r.networkRevisionId,
      role: 'networkGeometry',
    },
    correlationId: r.correlationId,
    ...(signal === undefined ? {} : { signal }),
  });
  if (!link.ok) return isNotFound(link.error) ? { kind: 'absent' } : failed(link.error);

  let bytes: ArrayBuffer;
  try {
    const response = await d.fetchFn(link.data.url, {
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      ...(signal === undefined ? {} : { signal }),
    });
    if (response.status === 404) return { kind: 'absent' };
    if (!response.ok) return failed(null, response.status);
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_NETWORK_GEOMETRY_BYTES) return invalid();
    bytes = await response.arrayBuffer();
  } catch {
    // The URL is never logged: only the category and the ids.
    return failed(null);
  }
  if (bytes.byteLength > MAX_NETWORK_GEOMETRY_BYTES) return invalid();

  const answer = await d.worker.process({ bytes, networkRevisionId: r.networkRevisionId });
  if (!answer.ok) return invalid();
  d.logger.log(
    buildPlaybackLog('PLAYBACK_SCENE_GEOMETRY_LOADED', {
      ...base,
      laneCount: answer.counts.lanes,
      connectionCount: answer.counts.connections,
      junctionCount: answer.counts.junctions,
      parseMs: answer.parseMs,
      buildMs: answer.buildMs,
    }),
  );
  return {
    kind: 'ready',
    geometry: {
      surfaces: answer.surfaces,
      markings: answer.markings,
      arrows: answer.arrows,
      heads: answer.heads,
      counts: answer.counts,
      headRefs: answer.headRefs,
      signals: answer.signals,
      knownTlsIds: new Set(answer.knownTlsIds),
    },
  };
}
