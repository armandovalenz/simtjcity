// Edge metrics for the Congestion_Layer (Requirement 5, X-02). The Results_Response lists
// `manifest.edgeMetricsKey` with a presigned URL; the document is fetched once, its SHA-256 is
// compared with `manifest.artifactChecksums` (like a chunk, 8.4), it is parsed with the
// `EdgeMetrics` contract and its `networkRevisionId` must equal the run's. Anything else leaves the
// layer unavailable: one PLAYBACK_* log entry, no substitute data, and playback is not affected.
import { parseContract, type ContractOf } from '@simtj/contracts';
import type { ClientLogger } from '../../../shared/logging/types';
import { sha256Checksum } from '../chunks/checksum';
import type { Run, RunResultsView } from '../chunks/types';
import { buildPlaybackLog } from '../logging';

export type EdgeMetrics = ContractOf<'EdgeMetrics'>;

/** Upper bound on the bytes read before parsing (645 edges are 62 KB; the contract caps the items). */
export const MAX_EDGE_METRICS_BYTES = 8 * 1024 * 1024;

export type EdgeMetricsOutcome =
  | { status: 'absent' }
  | { status: 'ready'; metrics: EdgeMetrics }
  | {
      status: 'unavailable';
      reason: 'no-url' | 'fetch' | 'checksum' | 'invalid' | 'network-revision';
    };

export interface LoadEdgeMetricsDeps {
  fetchFn: typeof fetch;
  logger: ClientLogger;
  correlationId: string;
  signal?: AbortSignal;
}

export async function loadEdgeMetrics(
  view: RunResultsView,
  run: Pick<Run, 'runId' | 'networkRevisionId'>,
  d: LoadEdgeMetricsDeps,
): Promise<EdgeMetricsOutcome> {
  const key = view.manifest.edgeMetricsKey;
  if (key === undefined) return { status: 'absent' };
  const base = { runId: run.runId, correlationId: d.correlationId };
  const unavailable = (
    reason: Extract<EdgeMetricsOutcome, { status: 'unavailable' }>['reason'],
    httpStatus?: number,
  ): EdgeMetricsOutcome => {
    d.logger.log(
      buildPlaybackLog(
        reason === 'checksum' ? 'PLAYBACK_CHECKSUM_MISMATCH' : 'PLAYBACK_EDGE_METRICS_UNAVAILABLE',
        { ...base, ...(httpStatus === undefined ? {} : { httpStatus }) },
      ),
    );
    return { status: 'unavailable', reason };
  };
  const link = view.urls.find((u) => u.s3Key === key);
  const expected = view.manifest.artifactChecksums.find((c) => c.s3Key === key)?.checksum;
  if (link === undefined || expected === undefined) return unavailable('no-url');
  let bytes: ArrayBuffer;
  try {
    const response = await d.fetchFn(link.url, {
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      ...(d.signal === undefined ? {} : { signal: d.signal }),
    });
    if (!response.ok) return unavailable('fetch', response.status);
    bytes = await response.arrayBuffer();
  } catch {
    if (d.signal?.aborted === true) return { status: 'absent' };
    return unavailable('fetch');
  }
  if (bytes.byteLength > MAX_EDGE_METRICS_BYTES) return unavailable('invalid');
  if ((await sha256Checksum(bytes)) !== expected) return unavailable('checksum');
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return unavailable('invalid');
  }
  const parsed = parseContract('EdgeMetrics', json);
  if (!parsed.ok) return unavailable('invalid');
  if (parsed.value.networkRevisionId !== run.networkRevisionId) {
    return unavailable('network-revision');
  }
  return { status: 'ready', metrics: parsed.value };
}
