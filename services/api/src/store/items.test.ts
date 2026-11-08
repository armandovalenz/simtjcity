import {
  MAX_FAILURE_REASON_LENGTH,
  MAX_FAILURE_REASONS,
  MAX_METADATA_ITEM_BYTES,
  MAX_REASON_IDS,
  MAX_SUMO_ID_LENGTH,
  projectItemsPartitionValue,
  type ContractName,
} from '@simtj/contracts';
import {
  demandBuildArbitrary,
  projectArbitrary,
  projectDeletionRecordArbitrary,
  projectMembershipArbitrary,
  scenarioArbitrary,
  scenarioVersionArbitrary,
  studyAreaArbitrary,
  utcTimestampArbitrary,
  zoneSetPointerArbitrary,
} from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Item } from '../ports/types.js';
import {
  StoredContractError,
  demandBuildToItem,
  fromItem,
  idempotencyRecordToItem,
  membershipToItem,
  projectDeletionRecordToItem,
  projectToItem,
  scenarioToItem,
  scenarioVersionToItem,
  studyAreaToItem,
  zoneSetPointerToItem,
} from './items.js';

interface Doc {
  readonly projectId: string;
}

interface ProjectOwnedBuilder {
  readonly name: string;
  readonly contract: ContractName;
  readonly arbitrary: fc.Arbitrary<Doc>;
  readonly toItem: (doc: never) => Item;
}

// Property 'Validates' tags: GP-21 (ProjectItemsPK on the seven project-owned
// entities), Requirement 26.26 (item size and round trip).
const membershipWithProjectCreatedAt = fc.tuple(projectMembershipArbitrary, utcTimestampArbitrary);

const PROJECT_OWNED: readonly ProjectOwnedBuilder[] = [
  {
    name: 'Project',
    contract: 'Project',
    arbitrary: projectArbitrary,
    toItem: projectToItem,
  },
  {
    name: 'StudyArea',
    contract: 'StudyArea',
    arbitrary: studyAreaArbitrary,
    toItem: studyAreaToItem,
  },
  {
    name: 'Scenario',
    contract: 'Scenario',
    arbitrary: scenarioArbitrary,
    toItem: scenarioToItem,
  },
  {
    name: 'ScenarioVersion',
    contract: 'ScenarioVersion',
    arbitrary: scenarioVersionArbitrary,
    toItem: scenarioVersionToItem,
  },
  {
    name: 'ZoneSetPointer',
    contract: 'ZoneSetPointer',
    arbitrary: zoneSetPointerArbitrary,
    toItem: zoneSetPointerToItem,
  },
  {
    name: 'DemandBuild',
    contract: 'DemandBuild',
    arbitrary: demandBuildArbitrary,
    toItem: demandBuildToItem,
  },
];

describe('item builders: ProjectItemsPK (GP-21)', () => {
  for (const builder of PROJECT_OWNED) {
    it(`${builder.name} carries ProjectItemsPK = projectItemsPartitionValue(projectId)`, () => {
      fc.assert(
        fc.property(builder.arbitrary, (doc) => {
          const item = builder.toItem(doc as never);
          expect(item['ProjectItemsPK']).toBe(
            projectItemsPartitionValue({ projectId: doc.projectId }),
          );
        }),
      );
    });
  }

  it('Project_Membership carries ProjectItemsPK = projectItemsPartitionValue(projectId)', () => {
    fc.assert(
      fc.property(membershipWithProjectCreatedAt, ([membership, projectCreatedAt]) => {
        const item = membershipToItem(membership, projectCreatedAt);
        expect(item['ProjectItemsPK']).toBe(
          projectItemsPartitionValue({ projectId: membership.projectId }),
        );
      }),
    );
  });

  it('Project_Deletion_Record never carries ProjectItemsPK', () => {
    fc.assert(
      fc.property(
        projectDeletionRecordArbitrary,
        fc.option(fc.string(), { nil: undefined }),
        (record, attempt) => {
          const item = projectDeletionRecordToItem(record, attempt);
          expect(Object.hasOwn(item, 'ProjectItemsPK')).toBe(false);
        },
      ),
    );
  });

  it('Idempotency_Record never carries ProjectItemsPK', () => {
    const item = idempotencyRecordToItem('sub-1', 'key-0123456789abcdef', {
      state: 'IN_PROGRESS',
      requestHash: 'ab',
      reserved: {},
      lockExpiresAt: 1,
      expiresAt: 1,
    });
    expect(Object.hasOwn(item, 'ProjectItemsPK')).toBe(false);
    expect(item['PK']).toBe('IDEMP#sub-1');
    expect(item['SK']).toBe('KEY#key-0123456789abcdef');
  });
});

describe('item builders: fromItem(toItem(doc)) round trip', () => {
  for (const builder of PROJECT_OWNED) {
    it(`${builder.name} round-trips`, () => {
      fc.assert(
        fc.property(builder.arbitrary, (doc) => {
          const item = builder.toItem(doc as never);
          expect(fromItem(builder.contract, item)).toEqual(doc);
        }),
      );
    });
  }

  it('Project_Membership round-trips', () => {
    fc.assert(
      fc.property(membershipWithProjectCreatedAt, ([membership, projectCreatedAt]) => {
        const item = membershipToItem(membership, projectCreatedAt);
        expect(fromItem('ProjectMembership', item)).toEqual(membership);
      }),
    );
  });

  it('Project_Deletion_Record round-trips and drops workerAttemptId', () => {
    fc.assert(
      fc.property(
        projectDeletionRecordArbitrary,
        fc.string({ minLength: 1 }),
        (record, attempt) => {
          const item = projectDeletionRecordToItem(record, attempt);
          expect(item['workerAttemptId']).toBe(attempt);
          expect(fromItem('ProjectDeletionRecord', item)).toEqual(record);
        },
      ),
    );
  });
});

describe('item builders: key and index attributes', () => {
  it('a deleting Project has no GSI1 keys (GP-22); a live one has them', () => {
    fc.assert(
      fc.property(projectArbitrary, (project) => {
        const item = projectToItem(project);
        if (project.deleting === true) {
          expect(Object.hasOwn(item, 'GSI1PK')).toBe(false);
          expect(Object.hasOwn(item, 'GSI1SK')).toBe(false);
        } else {
          expect(item['GSI1PK']).toBe('PROJECTS');
          expect(item['GSI1SK']).toBe(`PROJECT#${project.createdAt}#${project.projectId}`);
        }
        expect(item['PK']).toBe(`PROJECT#${project.projectId}`);
        expect(item['SK']).toBe('META');
      }),
    );
  });

  it('Project_Membership uses the Member_Index keys', () => {
    fc.assert(
      fc.property(membershipWithProjectCreatedAt, ([membership, projectCreatedAt]) => {
        const m = membership as unknown as { projectId: string; userSub: string };
        const item = membershipToItem(membership, projectCreatedAt);
        expect(item['PK']).toBe(`PROJECT#${m.projectId}`);
        expect(item['SK']).toBe(`MEMBER#${m.userSub}`);
        expect(item['MemberPK']).toBe(`MEMBER#${m.userSub}`);
        expect(item['MemberSK']).toBe(`PROJECT#${projectCreatedAt}#${m.projectId}`);
      }),
    );
  });

  it('ScenarioVersion lives in the SCENARIO partition', () => {
    fc.assert(
      fc.property(scenarioVersionArbitrary, (version) => {
        const item = scenarioVersionToItem(version);
        expect(item['PK']).toBe(`SCENARIO#${version.scenarioId}`);
        expect(item['SK']).toBe(`VERSION#${version.versionId}`);
      }),
    );
  });

  it('Project_Deletion_Record sits outside the project partition', () => {
    fc.assert(
      fc.property(projectDeletionRecordArbitrary, (record) => {
        const item = projectDeletionRecordToItem(record);
        expect(item['PK']).toBe(`PROJECTDELETION#${(record as Doc).projectId}`);
        expect(item['SK']).toBe('META');
      }),
    );
  });
});

function omit(item: Item, attribute: string): Item {
  return Object.fromEntries(Object.entries(item).filter(([name]) => name !== attribute));
}

describe('fromItem on corrupted items', () => {
  const sample = fc.sample(studyAreaArbitrary, 1)[0];
  if (sample === undefined) throw new Error('no sample');
  const valid = studyAreaToItem(sample as Parameters<typeof studyAreaToItem>[0]);

  it('throws StoredContractError with errorCode STORED_CONTRACT for an unknown attribute', () => {
    const corrupted = { ...valid, injected: 'x' };
    expect(() => fromItem('StudyArea', corrupted)).toThrow(StoredContractError);
    try {
      fromItem('StudyArea', corrupted);
    } catch (error) {
      expect(error).toBeInstanceOf(StoredContractError);
      expect((error as StoredContractError).errorCode).toBe('STORED_CONTRACT');
      expect((error as StoredContractError).contract).toBe('StudyArea');
      // The message carries no item content (16.5).
      expect((error as StoredContractError).message).not.toContain('injected');
    }
  });

  it('throws for a missing required field', () => {
    const withoutName = omit(valid, 'name');
    expect(() => fromItem('StudyArea', withoutName)).toThrow(StoredContractError);
  });

  it('throws for a field of the wrong type', () => {
    expect(() => fromItem('StudyArea', { ...valid, status: 42 })).toThrow(StoredContractError);
  });

  it('throws for every builder when a required field is removed', () => {
    for (const builder of PROJECT_OWNED) {
      const doc = fc.sample(builder.arbitrary, 1)[0];
      if (doc === undefined) throw new Error('no sample');
      const item = builder.toItem(doc as never);
      const corrupted = omit(item, 'projectId');
      expect(() => fromItem(builder.contract, corrupted), builder.name).toThrow(
        StoredContractError,
      );
    }
  });

  it('does not accept key attributes as contract fields', () => {
    // PK etc. are stripped, so a valid item still parses with them present...
    expect(fromItem('StudyArea', valid)).toEqual(sample);
    // ...and a stray non-key attribute is not silently dropped.
    expect(() => fromItem('StudyArea', { ...valid, ProjectItemsPK2: 'x' })).toThrow(
      StoredContractError,
    );
  });
});

describe('item size (Requirement 26.26)', () => {
  const boundary: { type: 'Polygon'; coordinates: [number, number][][] } = {
    type: 'Polygon',
    coordinates: [
      [
        [-117.03, 32.5],
        [-117.0, 32.5],
        [-117.0, 32.53],
        [-117.03, 32.53],
        [-117.03, 32.5],
      ],
    ],
  };

  function failedAreaWith(idLength: number): Item {
    const id = 'e'.repeat(idLength);
    const reason = 'r'.repeat(MAX_FAILURE_REASON_LENGTH);
    const area = {
      schemaVersion: '1.0.0',
      areaId: 'area-demo',
      projectId: 'prj-demo',
      name: 'n'.repeat(120),
      boundary,
      bboxWgs84: [-117.03, 32.5, -117.0, 32.53],
      boundaryS3Key: 'k'.repeat(1_024),
      status: 'FAILED',
      failure: {
        code: 'NETWORK_PARSE_FAILED',
        reasons: Array.from({ length: MAX_FAILURE_REASONS }, () => ({
          reason,
          ids: Array.from({ length: MAX_REASON_IDS }, () => id),
          count: 1,
        })),
      },
    };
    const item = studyAreaToItem(area as never);
    // The item must also still be a valid StudyArea.
    expect(fromItem('StudyArea', item)).toEqual(area);
    return item;
  }

  const bytes = (item: Item): number => Buffer.byteLength(JSON.stringify(item), 'utf8');

  // contracts-agent bounded StudyArea.failure (MAX_FAILURE_REASONS,
  // MAX_REASON_IDS, MAX_FAILURE_REASON_LENGTH) so the worst case fits.
  it('the contract-maximum StudyArea stays under MAX_METADATA_ITEM_BYTES', () => {
    expect(bytes(failedAreaWith(MAX_SUMO_ID_LENGTH))).toBeLessThan(MAX_METADATA_ITEM_BYTES);
  });
});
