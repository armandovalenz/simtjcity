import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  selectDeletionTargets,
  type DeletionAnomaly,
  type DeletionItemRef,
} from './deletion-target-selector.js';

interface KeyEntry {
  readonly key: string;
  /** The reference model's owner, assigned when the generator creates the key. */
  readonly owner: string | null;
}
interface ItemEntry {
  readonly ref: DeletionItemRef;
  readonly owner: string | null;
}

/** 2 to 5 project IDs, some of them string prefixes of one another. */
const projectIds = fc
  .tuple(
    fc.stringMatching(/^prj-[a-z0-9]{1,4}$/),
    fc.array(fc.stringMatching(/^[a-z0-9]{1,2}$/), { minLength: 1, maxLength: 4 }),
  )
  .map(([base, suffixes]) => {
    const ids = [base];
    for (const s of suffixes) ids.push(`${ids.at(-1) ?? base}${s}`);
    return [...new Set(ids)];
  })
  .filter((ids) => ids.length >= 2);

const segment = fc.stringMatching(/^[a-z0-9.-]{1,8}$/);
const tables = fc.constantFrom('projects' as const, 'simulations' as const);

function keyEntries(ids: readonly string[]): fc.Arbitrary<KeyEntry[]> {
  const owned = fc
    .tuple(fc.constantFrom(...ids), fc.array(segment, { minLength: 1, maxLength: 3 }))
    .map(([id, parts]): KeyEntry => ({ key: `projects/${id}/${parts.join('/')}`, owner: id }));
  // `projects/<id>` with no trailing slash and `projects/<id>/` with nothing after it.
  const noSlash = fc
    .constantFrom(...ids)
    .map((id): KeyEntry => ({ key: `projects/${id}`, owner: null }));
  const emptyTail = fc
    .constantFrom(...ids)
    .map((id): KeyEntry => ({ key: `projects/${id}/`, owner: null }));
  const foreign = segment.map((s): KeyEntry => ({ key: `other/${s}`, owner: null }));
  return fc.array(fc.oneof(owned, owned, owned, noSlash, emptyTail, foreign), { maxLength: 40 });
}

function itemEntries(ids: readonly string[]): fc.Arbitrary<ItemEntry[]> {
  const projectPartition = fc
    .tuple(tables, fc.constantFrom(...ids), segment)
    .map(([table, id, sk]): ItemEntry => ({
      ref: { table, PK: `PROJECT#${id}`, SK: sk, ownerProjectId: id },
      owner: id,
    }));
  const childPartition = fc
    .tuple(
      tables,
      fc.constantFrom(...ids),
      fc.constantFrom('SCENARIO#', 'PROPOSAL#', 'RUN#', 'COMPARISON#', 'AI#'),
      segment,
      segment,
    )
    .map(([table, id, prefix, pk, sk]): ItemEntry => ({
      ref: { table, PK: `${prefix}${pk}`, SK: sk, ownerProjectId: id },
      owner: id,
    }));
  const record = fc.constantFrom(...ids).map((id): ItemEntry => ({
    ref: { table: 'projects', PK: `PROJECTDELETION#${id}`, SK: 'META', ownerProjectId: id },
    owner: null,
  }));
  const idempotency = fc
    .tuple(fc.constantFrom(...ids), segment, segment)
    .map(([id, sub, key]): ItemEntry => ({
      ref: { table: 'projects', PK: `IDEMP#${sub}`, SK: `KEY#${key}`, ownerProjectId: id },
      owner: null,
    }));
  // Claims one project but sits in another project's `PROJECT#` partition.
  const mislabelled = fc
    .tuple(fc.constantFrom(...ids), fc.constantFrom(...ids), segment)
    .filter(([claimed, partition]) => claimed !== partition)
    .map(([claimed, partition, sk]): ItemEntry => ({
      ref: { table: 'projects', PK: `PROJECT#${partition}`, SK: sk, ownerProjectId: claimed },
      owner: null,
    }));
  return fc.array(
    fc.oneof(
      projectPartition,
      projectPartition,
      childPartition,
      childPartition,
      record,
      idempotency,
      mislabelled,
    ),
    { maxLength: 40 },
  );
}

const scenario = projectIds.chain((ids) =>
  fc.record({
    ids: fc.constant(ids),
    target: fc.constantFrom(...ids),
    keys: keyEntries(ids),
    items: itemEntries(ids),
    /** Positions to repeat, so inputs contain duplicates. */
    repeats: fc.array(fc.nat(), { maxLength: 8 }),
  }),
);

function withRepeats<T>(list: readonly T[], repeats: readonly number[]): T[] {
  const out = [...list];
  if (list.length === 0) return out;
  for (const r of repeats) out.push(list[r % list.length] as T);
  return out;
}

const idOf = (i: DeletionItemRef): string => `${i.table}|${i.PK}|${i.SK}`;

describe('Deletion_Target_Selector properties', () => {
  it("Property 33: The Deletion_Target_Selector returns exactly the target project's keys. Validates: Requirements 29.19, 29.11", () => {
    fc.assert(
      fc.property(scenario, ({ target, keys, items, repeats }) => {
        const keyInput = withRepeats(keys, repeats);
        const itemInput = withRepeats(items, repeats);
        const anomalies: DeletionAnomaly[] = [];
        const out = selectDeletionTargets(
          target,
          keyInput.map((k) => k.key),
          itemInput.map((i) => i.ref),
          (a) => anomalies.push(a),
        );

        // Reference model: first occurrence of every key the generator owned by the target.
        const expectedKeys = [
          ...new Set(keyInput.filter((k) => k.owner === target).map((k) => k.key)),
        ];
        expect(out.s3Keys).toEqual(expectedKeys);

        const expectedItems = new Map<string, DeletionItemRef>();
        for (const i of itemInput) {
          if (i.owner === target && !expectedItems.has(idOf(i.ref))) {
            expectedItems.set(idOf(i.ref), i.ref);
          }
        }
        expect(out.items).toEqual([...expectedItems.values()]);

        // No key of another project, no deletion record, no idempotency record.
        for (const key of out.s3Keys) expect(key.startsWith(`projects/${target}/`)).toBe(true);
        for (const item of out.items) {
          expect(item.PK.startsWith('PROJECTDELETION#')).toBe(false);
          expect(item.PK.startsWith('IDEMP#')).toBe(false);
          if (item.PK.startsWith('PROJECT#')) expect(item.PK).toBe(`PROJECT#${target}`);
        }

        // Every mislabelled item claiming the target is reported, never returned.
        const expectedAnomalies = itemInput.filter(
          (i) =>
            i.ref.ownerProjectId === target &&
            i.ref.PK.startsWith('PROJECT#') &&
            i.ref.PK !== `PROJECT#${target}` &&
            !i.ref.PK.startsWith('PROJECTDELETION#'),
        );
        expect(anomalies).toHaveLength(expectedAnomalies.length);
      }),
    );
  });

  it('Property 34: The Deletion_Target_Selector is idempotent. Validates: Requirements 29.20', () => {
    fc.assert(
      fc.property(scenario, ({ target, keys, items, repeats }) => {
        const out = selectDeletionTargets(
          target,
          withRepeats(keys, repeats).map((k) => k.key),
          withRepeats(items, repeats).map((i) => i.ref),
        );
        const again = selectDeletionTargets(target, out.s3Keys, out.items);
        expect(again).toEqual(out);
      }),
    );
  });
});
