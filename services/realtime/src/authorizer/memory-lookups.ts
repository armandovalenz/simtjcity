// LABELLED FAKE: in-memory lookups seeded with the real key layout, recording every read.
// Used by tests only; never a substitute for the DynamoDB adapters in a cloud claim.
import { TOPIC_PROJECT_ID_PATTERN, TOPIC_RUN_ID_PATTERN } from '../topics.js';
import type { ProjectState } from './decide.js';
import type { MembershipLookup, ProjectLookup, RunLookup } from './ports.js';

export type MemoryRead =
  | { kind: 'run'; runId: string }
  | { kind: 'member'; projectId: string; sub: string }
  | { kind: 'project'; projectId: string };

export interface MemorySeed {
  /** runId → projectId */
  runs?: Readonly<Record<string, string>>;
  /** projectId → members' subs */
  members?: Readonly<Record<string, readonly string[]>>;
  /** projectId → state; absent means `missing` */
  projects?: Readonly<Record<string, Exclude<ProjectState, 'missing'>>>;
  /** Scripted faults: a lookup kind that rejects. */
  fail?: Partial<Record<MemoryRead['kind'], Error>>;
}

export interface MemoryLookups {
  readonly runs: RunLookup;
  readonly members: MembershipLookup;
  readonly projects: ProjectLookup;
  readonly reads: readonly MemoryRead[];
}

export function createMemoryLookups(seed: MemorySeed = {}): MemoryLookups {
  const reads: MemoryRead[] = [];
  return {
    reads,
    runs: {
      getRunProjectId(runId) {
        if (!TOPIC_RUN_ID_PATTERN.test(runId)) return Promise.resolve(null);
        reads.push({ kind: 'run', runId });
        if (seed.fail?.run !== undefined) return Promise.reject(seed.fail.run);
        const projectId = seed.runs?.[runId];
        if (projectId === undefined || !TOPIC_PROJECT_ID_PATTERN.test(projectId)) {
          return Promise.resolve(null);
        }
        return Promise.resolve(projectId);
      },
    },
    members: {
      isMember(projectId, sub) {
        reads.push({ kind: 'member', projectId, sub });
        if (seed.fail?.member !== undefined) return Promise.reject(seed.fail.member);
        return Promise.resolve(seed.members?.[projectId]?.includes(sub) === true);
      },
    },
    projects: {
      getProjectState(projectId) {
        reads.push({ kind: 'project', projectId });
        if (seed.fail?.project !== undefined) return Promise.reject(seed.fail.project);
        return Promise.resolve(seed.projects?.[projectId] ?? 'missing');
      },
    },
  };
}
