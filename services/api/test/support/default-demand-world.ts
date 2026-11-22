// Test support for the Default_Demand_Job (tasks 29.4 to 29.7): an in-memory world with a READY
// study area, its network indexes, and a FAKE Demand_Builder.
//
// FAKE: `FakeDemandBuilder` is NOT the Python Demand_Builder. It only mimics the observable
// state moves the real builder makes for a DEFAULT build (build item to READY or FAILED, one
// Demand_Pointer per zone set, `StudyArea.defaultDemand` to READY or FAILED). No SUMO tool runs.
// Not part of the build.
import {
  SYNTHETIC_DEMAND,
  SYSTEM_ACTOR_ID,
  networkFeatureIndexKey,
  networkIdIndexKey,
  type AxisAlignedBox,
  type DefaultDemand,
  type FeatureIndex,
  type NetworkIdIndex,
  type StudyArea,
} from '@simtj/contracts';
import { ConditionFailed } from '../../src/ports/db.js';
import {
  demandBuildKey,
  fromItem,
  projectPk,
  studyAreaKey,
  studyAreaToItem,
} from '../../src/store/items.js';
import { demandBuildUpdates } from '../../src/store/queries.js';
import { seedProject, type Harness } from './harness.js';

export const PROJECT = 'prj-01aaaa';
export const AREA = 'area-01aaaa';
export const T0 = '2026-01-01T00:00:00.000Z';
const JSON_TYPE = 'application/json';
const enc = (value: unknown): Uint8Array => Buffer.from(JSON.stringify(value), 'utf8');

export interface WorldInput {
  readonly boundary: AxisAlignedBox;
  readonly networkRevisionId: string;
  readonly featureIndex: FeatureIndex;
  readonly networkIdIndex: NetworkIdIndex;
  readonly projectId?: string;
  readonly areaId?: string;
}

export async function seedReadyArea(h: Harness, world: WorldInput): Promise<StudyArea> {
  const projectId = world.projectId ?? PROJECT;
  const areaId = world.areaId ?? AREA;
  await seedProject(h, projectId, T0);
  const ring = world.boundary.coordinates[0] ?? [];
  const lons = ring.map((p) => p[0]);
  const lats = ring.map((p) => p[1]);
  const area: StudyArea = {
    schemaVersion: '1.0.0',
    areaId,
    projectId,
    name: 'Zona Rio',
    boundary: world.boundary,
    bboxWgs84: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)],
    boundaryS3Key: `projects/${projectId}/areas/${areaId}/boundary.geojson`,
    status: 'READY',
    networkRevisionId: world.networkRevisionId,
  };
  await h.ports.db.put(studyAreaToItem(area));
  const revision = { projectId, areaId, networkRevisionId: world.networkRevisionId };
  await h.ports.blob.putImmutable(
    networkFeatureIndexKey(revision),
    enc(world.featureIndex),
    JSON_TYPE,
  );
  await h.ports.blob.putImmutable(
    networkIdIndexKey(revision),
    enc(world.networkIdIndex),
    JSON_TYPE,
  );
  return area;
}

export async function readDefaultDemand(
  h: Harness,
  projectId = PROJECT,
  areaId = AREA,
): Promise<{ area: StudyArea; defaultDemand: DefaultDemand | undefined }> {
  const item = await h.ports.db.get(studyAreaKey(projectId, areaId), { consistent: true });
  if (item === null) throw new Error('area missing');
  const area = fromItem('StudyArea', item);
  return { area, defaultDemand: area.defaultDemand };
}

/** Counts the stored items whose sort key starts with `prefix` and whose `origin` is DEFAULT. */
export function defaultItems(h: Harness, prefix: string): Record<string, unknown>[] {
  return h.ports.db
    .items()
    .filter(
      (i) => typeof i['SK'] === 'string' && i['SK'].startsWith(prefix) && i['origin'] === 'DEFAULT',
    );
}

/** FAKE Demand_Builder: see the file header. */
export class FakeDemandBuilder {
  constructor(private readonly h: Harness) {}

  /** Ends every PENDING DEFAULT build: `fail` gives a build failure code, otherwise READY. */
  async finishPending(fail?: { code: string; retryable: boolean }): Promise<number> {
    let done = 0;
    for (const item of defaultItems(this.h, 'DBUILD#')) {
      if (item['status'] !== 'PENDING') continue;
      const projectId = String(item['projectId']);
      const buildId = String(item['demandBuildId']);
      const zoneSetRevisionId = String(item['zoneSetRevisionId']);
      const networkRevisionId = String(item['networkRevisionId']);
      const pointer = await this.h.ports.db.get(
        { PK: projectPk(projectId), SK: `ZONESET#${zoneSetRevisionId}` },
        { consistent: true },
      );
      const areaId = String(pointer?.['areaId']);
      // The build moves BUILDING first, as the real builder does.
      const building = demandBuildUpdates.toBuilding(projectId, buildId);
      try {
        await this.h.ports.db.update(building.key, building.update, building.cond);
      } catch (error) {
        if (error instanceof ConditionFailed) continue;
        throw error;
      }
      if (fail !== undefined) {
        const g = demandBuildUpdates.toFailed(projectId, buildId, {
          code: fail.code as never,
          message: 'fake builder failure',
          retryable: fail.retryable,
        });
        await this.h.ports.db.update(g.key, g.update, g.cond);
        await this.setDefault(projectId, areaId, networkRevisionId, (current) => ({
          status: 'FAILED',
          assumptionsVersion: current.assumptionsVersion,
          ...(current.zoneSetRevisionId === undefined
            ? {}
            : { zoneSetRevisionId: current.zoneSetRevisionId }),
          failure: { code: fail.code as never, retryable: fail.retryable },
        }));
      } else {
        // One demand revision per zone set, as the fingerprint claim gives the real builder.
        const demandRevisionId = `demand-fake-${zoneSetRevisionId.slice(-12)}`;
        const key = { PK: projectPk(projectId), SK: `DEMAND#${demandRevisionId}` };
        if ((await this.h.ports.db.get(key)) === null) {
          await this.h.ports.db.put({
            ...key,
            ProjectItemsPK: `PROJECTITEMS#${projectId}`,
            GSI1PK: `ZONESET#${zoneSetRevisionId}#DEMANDS`,
            GSI1SK: `${T0}#${demandRevisionId}`,
            schemaVersion: '1.0.0',
            demandRevisionId,
            projectId,
            networkRevisionId,
            zoneSetRevisionId,
            demandBuildId: buildId,
            inputFingerprint: `sha256:${'0'.repeat(64)}`,
            status: 'READY',
            synthetic: true,
            dataLabel: SYNTHETIC_DEMAND,
            correlationId: '11111111-1111-4111-8111-111111111111',
            createdAt: T0,
            manifestS3Key: `projects/${projectId}/demand/${demandRevisionId}/manifest.json`,
            manifestChecksum: `sha256:${'1'.repeat(64)}`,
            origin: 'DEFAULT',
            assumptionsVersion: String(item['assumptionsVersion']),
          });
        }
        const ok = demandBuildUpdates.toReady(projectId, buildId, demandRevisionId);
        await this.h.ports.db.update(ok.key, ok.update, ok.cond);
        await this.setDefault(projectId, areaId, networkRevisionId, (current) => ({
          status: 'READY',
          assumptionsVersion: current.assumptionsVersion,
          zoneSetRevisionId,
          demandRevisionId,
        }));
      }
      done += 1;
    }
    return done;
  }

  private async setDefault(
    projectId: string,
    areaId: string,
    networkRevisionId: string,
    next: (current: DefaultDemand) => DefaultDemand,
  ): Promise<void> {
    const item = await this.h.ports.db.get(studyAreaKey(projectId, areaId), { consistent: true });
    const area = item === null ? undefined : fromItem('StudyArea', item);
    const current = area?.defaultDemand;
    if (
      current === undefined ||
      area?.networkRevisionId !== networkRevisionId ||
      (current.status !== 'PENDING' && current.status !== 'BUILDING')
    ) {
      return;
    }
    try {
      await this.h.ports.db.update(
        studyAreaKey(projectId, areaId),
        { set: { defaultDemand: next(current) } },
        { kind: 'equals', attribute: 'defaultDemand', value: current },
      );
    } catch (error) {
      if (!(error instanceof ConditionFailed)) throw error;
    }
  }
}

export { SYSTEM_ACTOR_ID, demandBuildKey };
