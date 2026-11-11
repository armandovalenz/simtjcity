// LABELED FAKE — an in-memory MODEL of the Projects_Table and Simulations_Table, not
// DynamoDB. It models only what the service relies on: a conditional pointer Put with
// the project ConditionCheck evaluated in item order [pointer, project], GSI1 ordering
// on GSI1SK, Limit/LastEvaluatedKey, a `deleting` flag and fault injection.
import { canonicalJson } from '@simtj/contracts';
import { StoreUnavailableError, type Item, type Key, type MetaStore } from '../app/ports.js';

/** Runs `fn` and turns a synchronous throw into a rejection, like an async port. */
function settle<T>(fn: () => T): Promise<T> {
  return new Promise((resolve) => {
    resolve(fn());
  });
}

export type MetaOp = 'get' | 'putPointerIfProjectActive' | 'queryGsi1';
type Table = 'projects' | 'simulations';

export class InMemoryMeta implements MetaStore {
  /** Labeled fake marker; tests may assert it. */
  readonly isFake = true as const;
  private readonly tables: Record<Table, Map<string, Item>> = {
    projects: new Map(),
    simulations: new Map(),
  };
  private readonly faults = new Map<MetaOp, number>();
  readonly callLog: { op: MetaOp; table?: Table; key?: string; consistent?: boolean }[] = [];

  private static id(key: { PK: string; SK: string }): string {
    return `${key.PK}\u0000${key.SK}`;
  }

  /** Seeds or replaces an item (test setup only; the service has no such port method). */
  seed(table: Table, item: Item): void {
    this.tables[table].set(
      InMemoryMeta.id(item as { PK: string; SK: string }),
      structuredClone(item),
    );
  }

  /** The `setDeleting` hook: marks `PROJECT#<projectId>/META` as `deleting = true`. */
  setDeleting(projectId: string, deleting = true): void {
    const id = InMemoryMeta.id({ PK: `PROJECT#${projectId}`, SK: 'META' });
    const existing = this.tables.projects.get(id);
    if (existing) this.tables.projects.set(id, { ...existing, deleting });
  }

  /** The next `times` calls of `op` throw `StoreUnavailableError`. */
  failNext(op: MetaOp, times = 1): void {
    this.faults.set(op, times);
  }

  private maybeFail(op: MetaOp): void {
    const left = this.faults.get(op) ?? 0;
    if (left > 0) {
      this.faults.set(op, left - 1);
      throw new StoreUnavailableError('injected fault');
    }
  }

  /** Byte-stable view of both tables for "nothing changed" assertions. */
  snapshot(): string {
    const dump = (t: Table): [string, Item][] =>
      [...this.tables[t].entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return canonicalJson({ projects: dump('projects'), simulations: dump('simulations') });
  }

  get(
    table: Table,
    key: { PK: string; SK: string },
    opts?: { consistent?: boolean },
  ): Promise<Item | null> {
    return settle(() => {
      this.callLog.push({
        op: 'get',
        table,
        key: InMemoryMeta.id(key),
        consistent: opts?.consistent === true,
      });
      this.maybeFail('get');
      const found = this.tables[table].get(InMemoryMeta.id(key));
      return found ? structuredClone(found) : null;
    });
  }

  putPointerIfProjectActive(
    item: Item,
    projectId: string,
  ): Promise<'written' | 'exists' | 'projectGone' | 'existsAndProjectGone'> {
    return settle(() => this.putSync(item, projectId));
  }

  private putSync(
    item: Item,
    projectId: string,
  ): 'written' | 'exists' | 'projectGone' | 'existsAndProjectGone' {
    this.callLog.push({ op: 'putPointerIfProjectActive' });
    this.maybeFail('putPointerIfProjectActive');
    const pointerId = InMemoryMeta.id(item as { PK: string; SK: string });
    const pointerExists = this.tables.projects.has(pointerId);
    const project = this.tables.projects.get(
      InMemoryMeta.id({ PK: `PROJECT#${projectId}`, SK: 'META' }),
    );
    const projectGone = project === undefined || project['deleting'] === true;
    if (pointerExists && projectGone) return 'existsAndProjectGone';
    if (pointerExists) return 'exists';
    if (projectGone) return 'projectGone';
    this.tables.projects.set(pointerId, structuredClone(item));
    return 'written';
  }

  queryGsi1(
    _table: 'projects',
    q: { pk: string; forward: false; limit: number; startKey?: Key },
  ): Promise<{ items: Item[]; lastKey?: Key }> {
    return settle(() => this.querySync(q));
  }

  private querySync(q: { pk: string; forward: false; limit: number; startKey?: Key }): {
    items: Item[];
    lastKey?: Key;
  } {
    this.callLog.push({ op: 'queryGsi1' });
    this.maybeFail('queryGsi1');
    const sk = (i: Item): string => String(i['GSI1SK']);
    let rows = [...this.tables.projects.values()].filter((i) => i['GSI1PK'] === q.pk);
    rows.sort((a, b) => (sk(a) < sk(b) ? 1 : sk(a) > sk(b) ? -1 : 0));
    const start = q.startKey?.GSI1SK;
    if (start !== undefined) rows = rows.filter((i) => sk(i) < start);
    const page = rows.slice(0, q.limit);
    const out: { items: Item[]; lastKey?: Key } = { items: page.map((i) => structuredClone(i)) };
    // Like DynamoDB, a full page carries LastEvaluatedKey even if nothing follows.
    const last = page[page.length - 1];
    if (page.length === q.limit && last !== undefined) {
      out.lastKey = {
        PK: String(last['PK']),
        SK: String(last['SK']),
        GSI1PK: String(last['GSI1PK']),
        GSI1SK: sk(last),
      };
    }
    return out;
  }
}
