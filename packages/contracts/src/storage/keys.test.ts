// Key_Builder unit tests, TypeScript side (Requirements 22.3, 22.4, 22.7,
// 26.14, 26.15; task 13.3). The property tests (13.5–13.8) cover the FOR ALL
// coverage; this file pins the fixed examples the task names:
//
// - trajectory chunk indices 1 and 9999 format as `0001` and `9999`; 0 and
//   10000 raise `KeyBuilderError` (22.3);
// - the template table carries no `latest`, date or other mutable segment (22.7);
// - the committed `fixtures/keys/project-deletion-keys.json` values match what
//   the DynamoDB key builders produce, so the TS and Python runs agree (26.14,
//   26.15);
// - one happy path and one `KeyBuilderError` for the S3 builders (22.4).

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import {
  KEY_TEMPLATES,
  KeyBuilderError,
  projectDeletionRecordKey,
  projectItemsPartitionValue,
  runTrajectoryKey,
  networkManifestKey,
} from './keys.js';

interface DeletionKeyCase {
  readonly projectId: string;
  readonly projectDeletionRecordKey: { readonly PK: string; readonly SK: string };
  readonly projectItemsPartitionValue: string;
}

const deletionKeys = JSON.parse(
  readFileSync(new URL('../../fixtures/keys/project-deletion-keys.json', import.meta.url), 'utf8'),
) as { cases: DeletionKeyCase[] };

const TRAJECTORY_ARGS = { projectId: 'prj-zonario', runId: 'run-zonario01' } as const;

describe('Feature: data-contracts, Key_Builder unit tests (22.3, 22.4, 22.7, 26.14, 26.15)', () => {
  it('formats chunk indices 1 and 9999 as 0001 and 9999 (22.3)', () => {
    expect(runTrajectoryKey({ ...TRAJECTORY_ARGS, chunkIndex: 1 })).toBe(
      'projects/prj-zonario/runs/run-zonario01/outputs/trajectories-0001.json.gz',
    );
    expect(runTrajectoryKey({ ...TRAJECTORY_ARGS, chunkIndex: 9999 })).toBe(
      'projects/prj-zonario/runs/run-zonario01/outputs/trajectories-9999.json.gz',
    );
  });

  it('rejects chunk indices 0 and 10000 with KeyBuilderError naming chunkIndex (22.3, 22.4)', () => {
    for (const bad of [0, 10000]) {
      expect(() => runTrajectoryKey({ ...TRAJECTORY_ARGS, chunkIndex: bad })).toThrow(
        KeyBuilderError,
      );
      try {
        runTrajectoryKey({ ...TRAJECTORY_ARGS, chunkIndex: bad });
        expect.unreachable('expected KeyBuilderError');
      } catch (error) {
        expect(error).toBeInstanceOf(KeyBuilderError);
        expect((error as KeyBuilderError).argument).toBe('chunkIndex');
        // The rejected value is never leaked in the message.
        expect((error as KeyBuilderError).message).not.toContain(String(bad));
      }
    }
  });

  it('has a happy-path S3 key and no mutable template segment (22.7)', () => {
    // Happy path: a well-formed network manifest key.
    expect(
      networkManifestKey({
        projectId: 'prj-zonario',
        areaId: 'area-zonario',
        networkRevisionId: 'net-zonario01',
      }),
    ).toBe('projects/prj-zonario/areas/area-zonario/revisions/net-zonario01/manifest.json');

    // 22.7: no literal segment in any template is `latest`, a date, or otherwise
    // mutable. Dates are the YYYY or YYYY-MM-DD shapes; `latest` is the common
    // mutable-pointer convention.
    const mutable = /(^|[/_-])latest([/_.-]|$)|\b\d{4}(-\d{2}(-\d{2})?)?\b/i;
    for (const [kind, template] of Object.entries(KEY_TEMPLATES)) {
      for (const segment of template) {
        if ('literal' in segment) {
          expect(
            mutable.test(segment.literal),
            `template ${kind} has a mutable literal segment: ${segment.literal}`,
          ).toBe(false);
        }
      }
    }
  });

  it('rejects a malformed S3 argument with KeyBuilderError naming the argument (22.4)', () => {
    try {
      networkManifestKey({
        projectId: 'prj-zonario',
        areaId: 'not-an-area-id',
        networkRevisionId: 'net-zonario01',
      });
      expect.unreachable('expected KeyBuilderError');
    } catch (error) {
      expect(error).toBeInstanceOf(KeyBuilderError);
      expect((error as KeyBuilderError).argument).toBe('areaId');
      expect((error as KeyBuilderError).message).not.toContain('not-an-area-id');
    }
  });

  it('matches the committed project-deletion key fixture (26.14, 26.15)', () => {
    expect(deletionKeys.cases.length).toBeGreaterThanOrEqual(3);
    // At least one projectId is a string prefix of another, proving the keys
    // still stay distinct and strip back to the right id (26.17 via fixture).
    const ids = deletionKeys.cases.map((c) => c.projectId);
    const hasPrefixPair = ids.some((a) => ids.some((b) => a !== b && b.startsWith(a)));
    expect(hasPrefixPair).toBe(true);

    for (const testCase of deletionKeys.cases) {
      expect(projectDeletionRecordKey({ projectId: testCase.projectId })).toEqual(
        testCase.projectDeletionRecordKey,
      );
      expect(projectItemsPartitionValue({ projectId: testCase.projectId })).toBe(
        testCase.projectItemsPartitionValue,
      );
    }
  });
});
