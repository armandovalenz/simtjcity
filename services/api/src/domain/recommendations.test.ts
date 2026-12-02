import { MAX_HELPER_MEMORY_TEXT_LENGTH, type Recommendation } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { DbRecommendationStore } from '../adapters/aws/recommendation-store.js';
import { createMemoryPorts } from '../adapters/memory/index.js';
import { InMemoryRecommendationStore } from '../adapters/memory/recommendation-store.js';
import type { RecommendationStore } from '../ports/recommendations.js';
import { memoryEntryText, truncateAtSentence } from './recommendations.js';

const record = (n: number, over: Partial<Recommendation> = {}): Recommendation => ({
  schemaVersion: '1.0.0',
  recommendationId: `rec-0000000000000000000000000${String(n)}`,
  projectId: 'prj-01aaaa',
  sourceAgent: 'planning',
  sourceRequestId: `req-0${String(n)}`,
  scenarioId: 'scn-01aaaa',
  scenarioVersionId: 'v000001',
  runIds: [],
  recommendations: [{ text: `Text ${String(n)}.` }],
  createdAt: '2026-01-01T00:00:00.000Z',
  createdBy: '22222222-2222-4222-8222-222222222222',
  ...over,
});

describe('truncateAtSentence', () => {
  it('returns a text that fits unchanged', () => {
    expect(truncateAtSentence('One. Two.', 20)).toEqual({ text: 'One. Two.', truncated: false });
    expect(truncateAtSentence('x'.repeat(600), 600).truncated).toBe(false);
  });
  it('keeps whole sentences up to the limit and flags the cut', () => {
    expect(truncateAtSentence('First one. Second one. Third one.', 25)).toEqual({
      text: 'First one. Second one.',
      truncated: true,
    });
  });
  it('treats a dot inside a number or a name as no boundary', () => {
    const out = truncateAtSentence('See Av. 5.5 now and then some more words follow here.', 20);
    expect(out.truncated).toBe(true);
    expect(out.text.length).toBeLessThanOrEqual(20);
  });
  it('cuts a first sentence that is too long at the last space', () => {
    expect(truncateAtSentence('alpha beta gamma delta', 12)).toEqual({
      text: 'alpha beta',
      truncated: true,
    });
  });
  it('hard cuts a text with no space and never splits a surrogate pair', () => {
    const out = truncateAtSentence('a😀'.repeat(10), 4);
    expect(out.truncated).toBe(true);
    expect(out.text.isWellFormed()).toBe(true);
    expect(out.text.length).toBeLessThanOrEqual(4);
  });
  it('never returns more than the limit', () => {
    for (const max of [1, 5, 17, 80]) {
      const out = truncateAtSentence('Una frase. Otra frase más larga. Y otra más.'.repeat(5), max);
      expect(out.text.length).toBeLessThanOrEqual(max);
    }
  });
});

describe('memoryEntryText', () => {
  it('points at the record and carries the first recommendation as the summary', () => {
    const text = memoryEntryText(record(1));
    expect(text).toContain('rec-00000000000000000000000001');
    expect(text).toContain('req-01');
    expect(text.endsWith('Text 1.')).toBe(true);
  });
  it('fits the memory text cap', () => {
    const long = record(1, { recommendations: [{ text: 'Word. '.repeat(100).trim() }] });
    expect(memoryEntryText(long).length).toBeLessThanOrEqual(MAX_HELPER_MEMORY_TEXT_LENGTH);
  });
});

/** The same behaviour from the in-memory adapter and the DynamoDB adapter over the memory Db. */
const stores: readonly [string, () => RecommendationStore][] = [
  ['InMemoryRecommendationStore', () => new InMemoryRecommendationStore()],
  ['DbRecommendationStore', () => new DbRecommendationStore(createMemoryPorts().db)],
];

describe.each(stores)('%s', (_name, make) => {
  it('creates a record and a marker, and finds both', async () => {
    const store = make();
    expect(await store.create(record(1))).toEqual({ kind: 'CREATED' });
    expect(await store.get('prj-01aaaa', record(1).recommendationId)).toEqual(record(1));
    expect(await store.findBySource('prj-01aaaa', 'req-01')).toBe(record(1).recommendationId);
  });

  it('writes nothing for a source that already has a record', async () => {
    const store = make();
    await store.create(record(1));
    const again = await store.create(record(2, { sourceRequestId: 'req-01' }));
    expect(again).toEqual({ kind: 'EXISTS', recommendationId: record(1).recommendationId });
    expect(await store.get('prj-01aaaa', record(2).recommendationId)).toBeNull();
  });

  it('lists newest first with a resumable page', async () => {
    const store = make();
    for (const n of [1, 2, 3]) await store.create(record(n));
    const first = await store.list('prj-01aaaa', { limit: 2 });
    expect(first.items.map((r) => r.sourceRequestId)).toEqual(['req-03', 'req-02']);
    expect(first.lastKey).toBeDefined();
    const rest = await store.list('prj-01aaaa', {
      limit: 2,
      ...(first.lastKey === undefined ? {} : { startKey: first.lastKey }),
    });
    expect(rest.items.map((r) => r.sourceRequestId)).toEqual(['req-01']);
    expect(rest.lastKey).toBeUndefined();
  });

  it('is scoped to the project', async () => {
    const store = make();
    await store.create(record(1));
    expect(await store.get('prj-01bbbb', record(1).recommendationId)).toBeNull();
    expect((await store.list('prj-01bbbb', { limit: 5 })).items).toEqual([]);
  });

  it('deletes the record and keeps the marker', async () => {
    const store = make();
    await store.create(record(1));
    await store.delete('prj-01aaaa', record(1).recommendationId);
    expect(await store.get('prj-01aaaa', record(1).recommendationId)).toBeNull();
    expect(await store.findBySource('prj-01aaaa', 'req-01')).toBe(record(1).recommendationId);
    await store.delete('prj-01aaaa', record(1).recommendationId);
  });
});

describe('DbRecommendationStore items', () => {
  it('stores both items in the project partition with ProjectItemsPK, so the cascade finds them', async () => {
    const ports = createMemoryPorts();
    await new DbRecommendationStore(ports.db).create(record(1));
    const page = await ports.db.query({
      index: 'ProjectItemsIndex',
      pk: 'PROJECTITEMS#prj-01aaaa',
      forward: true,
      limit: 10,
    });
    expect(page.items.map((i) => i['SK']).sort()).toEqual([
      'RECOMMENDATION#rec-00000000000000000000000001',
      'RECSRC#req-01',
    ]);
    expect(page.items.every((i) => i['PK'] === 'PROJECT#prj-01aaaa')).toBe(true);
  });
  it('fails closed on a stored item that no longer matches its contract', async () => {
    const ports = createMemoryPorts();
    await ports.db.put({
      PK: 'PROJECT#prj-01aaaa',
      SK: 'RECOMMENDATION#rec-00000000000000000000000001',
      broken: true,
    });
    await expect(
      new DbRecommendationStore(ports.db).list('prj-01aaaa', { limit: 5 }),
    ).rejects.toThrow('stored item does not match its contract');
  });
});
