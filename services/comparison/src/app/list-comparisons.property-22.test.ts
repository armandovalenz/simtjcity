import { MAX_COMPARISON_LIST_PAGE, parseContract, type ComparisonSummary } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { InMemoryMeta } from '../testing/in-memory-meta.js';
import { listComparisons } from './list-comparisons.js';
import { buildPointerItem } from './pointer.js';

const PROJECTS = [
  'prj-00000000000000000000000001',
  'prj-00000000000000000000000002',
  'prj-00000000000000000000000003',
] as const;
const POOL = [
  '2026-11-12T18:00:00.000Z',
  '2026-11-12T18:00:00.001Z',
  '2026-11-12T18:00:01.000Z',
  '2026-11-13T09:30:00.000Z',
] as const;
const RUN = 'run-00000000000000000000000001';
const CID = '00000000-0000-4000-8000-0000000000c1';

const hex26 = fc.stringMatching(/^[0-9a-f]{26}$/);
const pointerSpec = fc.record({
  project: fc.integer({ min: 0, max: PROJECTS.length - 1 }),
  at: fc.integer({ min: 0, max: POOL.length - 1 }),
  hex: hex26,
  comparable: fc.boolean(),
});

function seed(
  meta: InMemoryMeta,
  specs: readonly { project: number; at: number; hex: string; comparable: boolean }[],
): void {
  for (const s of specs) {
    const projectId = PROJECTS[s.project] ?? PROJECTS[0];
    const comparisonId = `cmp-${s.hex}`;
    meta.seed(
      'projects',
      buildPointerItem({
        result: {
          comparisonId,
          projectId,
          baselineRunId: RUN,
          comparisonRunIds: ['run-00000000000000000000000002'],
          comparisonKind: 'STREET_CHANGE',
          comparable: s.comparable,
          createdAt: POOL[s.at] ?? POOL[0],
        },
        resultS3Key: `projects/${projectId}/comparisons/${comparisonId}/result.json`,
        resultChecksum: `sha256:${'b'.repeat(64)}`,
        createdBy: '00000000-0000-4000-8000-0000000000a1',
      }),
    );
  }
}

async function readAll(
  meta: InMemoryMeta,
  projectId: string,
): Promise<{ pages: ComparisonSummary[][]; tokens: (string | null)[] }> {
  const pages: ComparisonSummary[][] = [];
  const tokens: (string | null)[] = [];
  let token: string | undefined;
  for (let guard = 0; guard < 20; guard += 1) {
    const out = await listComparisons(
      { meta },
      { projectId, nextToken: token, correlationId: CID },
    );
    if (!('body' in out)) throw new Error('list failed');
    pages.push(out.body.items);
    tokens.push(out.body.nextToken);
    if (out.body.nextToken === null) break;
    token = out.body.nextToken;
  }
  return { pages, tokens };
}

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 22: The comparison list is complete, ordered and minimal
  it('Property 22: The comparison list is complete, ordered and minimal (Validates: Requirements 13.1, 13.2, 13.6)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(pointerSpec, { maxLength: 200, selector: (s) => s.hex }),
        fc.integer({ min: 0, max: PROJECTS.length - 1 }),
        async (specs, which) => {
          const meta = new InMemoryMeta();
          seed(meta, specs);
          const projectId = PROJECTS[which] ?? PROJECTS[0];
          const { pages, tokens } = await readAll(meta, projectId);
          const expected = specs
            .filter((s) => PROJECTS[s.project] === projectId)
            .map((s) => ({ id: `cmp-${s.hex}`, at: POOL[s.at] ?? POOL[0] }))
            .sort((a, b) =>
              a.at !== b.at ? (a.at < b.at ? 1 : -1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
            );
          const flat = pages.flat();
          expect(flat.map((i) => i.comparisonId)).toEqual(expected.map((e) => e.id));
          for (const page of pages)
            expect(page.length).toBeLessThanOrEqual(MAX_COMPARISON_LIST_PAGE);
          expect(tokens[tokens.length - 1]).toBeNull();
          tokens.slice(0, -1).forEach((t) => {
            expect(t).not.toBeNull();
          });
          for (const item of flat) {
            expect(Object.keys(item).sort()).toEqual(
              [
                'baselineRunId',
                'comparable',
                'comparisonId',
                'comparisonKind',
                'comparisonRunIds',
                'createdAt',
              ].sort(),
            );
          }
          pages.forEach((items, k) => {
            expect(
              parseContract('ComparisonListResponse', { items, nextToken: tokens[k] ?? null }).ok,
            ).toBe(true);
          });
        },
      ),
    );
  });

  it('example: 51 pointers give two pages; a createdAt tie orders by comparisonId ascending', async () => {
    const meta = new InMemoryMeta();
    const specs = Array.from({ length: 51 }, (_, k) => ({
      project: 0,
      at: 0,
      hex: k.toString(16).padStart(26, '0'),
      comparable: true,
    }));
    seed(meta, specs);
    const { pages, tokens } = await readAll(meta, PROJECTS[0]);
    expect(pages.map((p) => p.length)).toEqual([50, 1]);
    expect(tokens[0]).not.toBeNull();
    expect(tokens[1]).toBeNull();
    expect(pages[0]?.[0]?.comparisonId).toBe(`cmp-${'0'.repeat(26)}`);
    expect(pages[1]?.[0]?.comparisonId).toBe(`cmp-${'0'.repeat(24)}32`);
  });

  it('example: a token from another project is VALIDATION_ERROR at /nextToken', async () => {
    const meta = new InMemoryMeta();
    seed(
      meta,
      Array.from({ length: 51 }, (_, k) => ({
        project: 0,
        at: 0,
        hex: k.toString(16).padStart(26, '0'),
        comparable: true,
      })),
    );
    const first = await listComparisons({ meta }, { projectId: PROJECTS[0], correlationId: CID });
    if (!('body' in first) || first.body.nextToken === null) throw new Error('no token');
    const out = await listComparisons(
      { meta },
      { projectId: PROJECTS[1], nextToken: first.body.nextToken, correlationId: CID },
    );
    expect(out.status).toBe(400);
    if (!('envelope' in out)) throw new Error('expected an envelope');
    expect(out.envelope.code).toBe('VALIDATION_ERROR');
    expect(out.envelope.fieldErrors?.[0]?.path).toBe('/nextToken');
  });

  it('example: an empty project lists nothing', async () => {
    const meta = new InMemoryMeta();
    const out = await listComparisons({ meta }, { projectId: PROJECTS[0], correlationId: CID });
    if (!('body' in out)) throw new Error('expected a body');
    expect(out.body).toEqual({ items: [], nextToken: null });
  });
});
