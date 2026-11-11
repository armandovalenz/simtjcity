// LABELED FAKE WORLD — seeds the in-memory MetaStore and BlobStore with the items and
// objects the service reads, and builds API Gateway v2 event fixtures. Nothing here is
// AWS; the stores are the labeled fakes of this folder.
import {
  canonicalJson,
  CURRENT_SCHEMA_VERSION,
  demandManifestKey,
  parseContract,
  runMetricsKey,
  runResultManifestKey,
  type Role,
} from '@simtj/contracts';
import { PROJECT_ITEMS_PK_ATTRIBUTE, projectItemsPartitionValue } from '@simtj/contracts';
import type { RequestLog } from '../app/log.js';
import type { Clock, IdSource, Logger } from '../app/ports.js';
import { checksumOf } from '../eligibility/run-artifacts.js';
import type { DemandSnapshot, RunSnapshot } from '../engine/snapshots.js';
import type { APIGatewayProxyEventV2, HandlerPorts, LambdaContext } from '../handler.js';
import { artifactsFor, type Defects } from './artifacts.js';
import { InMemoryBlob } from './in-memory-blob.js';
import { InMemoryMeta } from './in-memory-meta.js';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

export const SUBS = {
  admin: '00000000-0000-4000-8000-0000000000a1',
  scenarioAdmin: '00000000-0000-4000-8000-0000000000a2',
  runner: '00000000-0000-4000-8000-0000000000a3',
  player: '00000000-0000-4000-8000-0000000000a4',
  outsider: '00000000-0000-4000-8000-0000000000a5',
} as const;

export const GROUP_OF: Readonly<Record<Role, string>> = Object.freeze({
  'simtj-admin': 'simtj-admin',
  'simtj-scenario-admin': 'simtj-scenario-admin',
  'simtj-scenario-runner': 'simtj-scenario-runner',
  'simtj-player': 'simtj-player',
});

/** Fixed-width clock that advances one millisecond per call. */
export class SequenceClock implements Clock {
  private n = 0;
  nowIso(): string {
    this.n += 1;
    return new Date(Date.UTC(2026, 10, 12, 18, 0, 0, 0) + this.n).toISOString();
  }
}

export class SequenceIds implements IdSource {
  private n = 0;
  uuid(): string {
    this.n += 1;
    return `00000000-0000-4000-8000-${String(this.n).padStart(12, '0')}`;
  }
}

export class CollectingLogger implements Logger {
  readonly lines: RequestLog[] = [];
  info(line: RequestLog): void {
    this.lines.push(line);
  }
  error(line: RequestLog): void {
    this.lines.push(line);
  }
}

export class World {
  readonly meta = new InMemoryMeta();
  readonly blobs = new InMemoryBlob();
  readonly clock = new SequenceClock();
  readonly ids = new SequenceIds();
  readonly logger = new CollectingLogger();

  ports(): HandlerPorts {
    return {
      meta: this.meta,
      blobs: this.blobs,
      clock: this.clock,
      ids: this.ids,
      logger: this.logger,
    };
  }

  seedProject(projectId: string, opts: { deleting?: boolean } = {}): void {
    const project = parseContract('Project', {
      schemaVersion: CURRENT_SCHEMA_VERSION.Project,
      projectId,
      createdBy: SUBS.admin,
      name: 'Test project',
      createdAt: '2026-11-01T00:00:00.000Z',
      ...(opts.deleting === undefined ? {} : { deleting: opts.deleting }),
    });
    if (!project.ok) throw new Error('world: invalid project');
    this.meta.seed('projects', {
      ...project.value,
      PK: `PROJECT#${projectId}`,
      SK: 'META',
      [PROJECT_ITEMS_PK_ATTRIBUTE]: projectItemsPartitionValue({ projectId }),
    });
  }

  seedMember(projectId: string, sub: string): void {
    const member = parseContract('ProjectMembership', {
      schemaVersion: CURRENT_SCHEMA_VERSION.ProjectMembership,
      projectId,
      userSub: sub,
      addedBy: SUBS.admin,
      addedAt: '2026-11-01T00:00:00.000Z',
    });
    if (!member.ok) throw new Error('world: invalid membership');
    this.meta.seed('projects', {
      ...member.value,
      PK: `PROJECT#${projectId}`,
      SK: `MEMBER#${sub}`,
    });
  }

  /** Seeds the Run item, the ScenarioVersion item and both run objects. */
  seedSnapshot(s: RunSnapshot, defects: Defects = {}): void {
    const a = artifactsFor(s, defects);
    const { run } = a;
    this.meta.seed('simulations', { ...run, PK: `RUN#${run.runId}`, SK: 'META' });
    this.meta.seed('projects', {
      ...s.version,
      PK: `SCENARIO#${s.version.scenarioId}`,
      SK: `VERSION#${s.version.versionId}`,
    });
    if (a.manifestBytes !== null) {
      this.blobs.seed(
        runResultManifestKey({ projectId: run.projectId, runId: run.runId }),
        a.manifestBytes,
      );
    }
    if (a.metricsBytes !== null) {
      this.blobs.seed(
        runMetricsKey({ projectId: run.projectId, runId: run.runId }),
        a.metricsBytes,
      );
    }
  }

  /** Seeds a READY Demand_Pointer and its manifest object. */
  seedDemand(projectId: string, d: DemandSnapshot): void {
    const bytes = enc(canonicalJson(d.manifest));
    const key = demandManifestKey({ projectId, demandRevisionId: d.manifest.demandRevisionId });
    this.blobs.seed(key, bytes);
    const pointer = parseContract('DemandPointer', {
      schemaVersion: CURRENT_SCHEMA_VERSION.DemandPointer,
      demandRevisionId: d.manifest.demandRevisionId,
      projectId,
      networkRevisionId: d.manifest.networkRevisionId,
      zoneSetRevisionId: 'zones-00000000000000000000000001',
      demandBuildId: 'dbuild-00000000000000000000000001',
      inputFingerprint: `sha256:${'a'.repeat(64)}`,
      status: 'READY',
      synthetic: true,
      dataLabel: 'SYNTHETIC_DEMAND',
      correlationId: '00000000-0000-4000-8000-000000000009',
      createdAt: '2026-11-01T00:00:00.000Z',
      manifestS3Key: key,
      manifestChecksum: checksumOf(bytes),
    });
    if (!pointer.ok)
      throw new Error(`world: invalid demand pointer ${JSON.stringify(pointer.issues)}`);
    this.meta.seed('projects', {
      ...pointer.value,
      PK: `PROJECT#${projectId}`,
      SK: `DEMAND#${d.manifest.demandRevisionId}`,
    });
  }
}

export function eventFor(
  routeKey: string,
  o: {
    sub?: string | undefined;
    groups?: unknown;
    body?: unknown;
    rawBody?: string;
    isBase64Encoded?: boolean;
    pathParameters?: Record<string, string>;
    query?: Record<string, string>;
    headers?: Record<string, string>;
    extraClaims?: Record<string, unknown>;
  } = {},
): APIGatewayProxyEventV2 {
  const claims: Record<string, unknown> = { ...o.extraClaims };
  if (o.sub !== undefined) claims['sub'] = o.sub;
  if (o.groups !== undefined) claims['cognito:groups'] = o.groups;
  const rawBody = o.rawBody ?? (o.body === undefined ? undefined : JSON.stringify(o.body));
  return {
    routeKey,
    headers: o.headers ?? {},
    queryStringParameters: o.query,
    pathParameters: o.pathParameters,
    body: rawBody,
    isBase64Encoded: o.isBase64Encoded ?? false,
    requestContext: {
      requestId: 'apigw-request-id',
      authorizer: { jwt: { claims } },
    },
  };
}

export const CONTEXT: LambdaContext = { awsRequestId: 'lambda-request-id' };
