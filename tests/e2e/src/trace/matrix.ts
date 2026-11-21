import type { RequirementDef } from './requirements.js';
import type { ReqTag } from './tags.js';

export interface TraceTest {
  readonly file: string;
  readonly name: string | null;
}
export interface TraceRequirement {
  readonly id: string;
  readonly spec: string;
  readonly priority: string | null;
  readonly tests: readonly TraceTest[];
}
export interface TraceMatrix {
  readonly requirements: readonly TraceRequirement[];
}

const cmpName = (a: string | null, b: string | null): number => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1);

export function buildTraceMatrix(
  defs: readonly RequirementDef[],
  tags: readonly ReqTag[],
): { matrix: TraceMatrix; unmappedP0: string[]; unknownTags: ReqTag[] } {
  const known = new Set(defs.map((d) => d.id));
  const byId = new Map<string, Map<string, TraceTest>>();
  for (const t of tags) {
    if (!known.has(t.reqId)) continue;
    const m = byId.get(t.reqId) ?? new Map<string, TraceTest>();
    m.set(`${t.file}\u0000${t.testName ?? ''}\u0000${String(t.testName === null)}`, { file: t.file, name: t.testName });
    byId.set(t.reqId, m);
  }
  const sortedDefs = [...defs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const requirements = sortedDefs.map((d) => ({
    id: d.id,
    spec: d.spec,
    priority: d.priority,
    tests: [...(byId.get(d.id)?.values() ?? [])].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : cmpName(a.name, b.name))),
  }));
  return {
    matrix: { requirements },
    unmappedP0: requirements.filter((r) => r.priority === 'P0' && r.tests.length === 0).map((r) => r.id),
    unknownTags: tags.filter((t) => !known.has(t.reqId)),
  };
}
