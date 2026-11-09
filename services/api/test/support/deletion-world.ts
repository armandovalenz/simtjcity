// Test fixtures for project deletion: a project with children in several
// partitions of both tables and objects in a versioned in-memory bucket.
// In-memory fakes only; nothing here is a real AWS run.
import { projectItemsPartitionValue } from '@simtj/contracts';
import type { Harness } from './harness.js';
import { USER_A_SUB, seedMember, seedProject } from './harness.js';

export interface WorldOptions {
  /** Statuses of the runs written to the Simulations_Table. */
  readonly runs?: readonly string[];
  readonly objects?: number;
  readonly versions?: number;
  readonly areas?: number;
}

export interface World {
  readonly projectId: string;
  readonly objectKeys: string[];
}

/** Seeds one project and everything the cascade must remove. */
export async function seedWorld(
  h: Harness,
  projectId: string,
  createdAt: string,
  options: WorldOptions = {},
): Promise<World> {
  const { db, blob } = h.ports;
  const itemsPk = projectItemsPartitionValue({ projectId });
  await seedProject(h, projectId, createdAt);
  await seedMember(h, projectId, createdAt, USER_A_SUB);
  const suffix = projectId.slice('prj-'.length);
  for (let i = 0; i < (options.areas ?? 1); i += 1) {
    await db.put({
      PK: `PROJECT#${projectId}`,
      SK: `AREA#area-${suffix}${String(i)}`,
      ProjectItemsPK: itemsPk,
    });
  }
  for (let i = 1; i <= (options.versions ?? 2); i += 1) {
    await db.put({
      PK: `SCENARIO#scn-${suffix}`,
      SK: `VERSION#v${String(i).padStart(6, '0')}`,
      ProjectItemsPK: itemsPk,
    });
  }
  const runs = options.runs ?? ['SUCCEEDED'];
  for (const [i, status] of runs.entries()) {
    await db.update(
      { PK: `RUN#run-${suffix}${String(i)}`, SK: 'META' },
      { set: { status, ProjectItemsPK: itemsPk }, table: 'simulations' },
    );
  }
  const objectKeys: string[] = [];
  for (let i = 0; i < (options.objects ?? 3); i += 1) {
    const key = `projects/${projectId}/areas/a${String(i)}/roads.geojson`;
    // A first version, then a delete marker, then a current one: leaves a noncurrent version.
    await blob.putImmutable(key, new Uint8Array([1, i]), 'application/json');
    await blob.delete(key);
    await blob.putImmutable(key, new Uint8Array([2, i]), 'application/json');
    objectKeys.push(key);
  }
  return { projectId, objectKeys };
}
