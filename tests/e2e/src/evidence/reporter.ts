import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestResult } from '@playwright/test/reporter';
import { overallResult } from './statuses.js';
import { reqIdsOf, testIdOf, toTestRecords, type AttemptRecord, type QuarantineEntry, type RawTest } from './records.js';

/** Writes `.output/test-records.json`; the global teardown merges it into the Evidence_Report. */
export default class EvidenceReporter implements Reporter {
  private root = '';
  private readonly raw = new Map<string, { project: string; attempts: AttemptRecord[]; skipReason?: string; reqIds: string[] }>();
  private config: FullConfig | null = null;
  private suite: Suite | null = null;

  onBegin(config: FullConfig, suite: Suite): void {
    this.config = config;
    this.suite = suite;
    this.root = config.rootDir;
  }

  private id(test: TestCase): string {
    return testIdOf(relative(this.root, test.location.file), test.titlePath().slice(3));
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const id = this.id(test);
    const e = this.raw.get(id) ?? { project: test.parent.project()?.name ?? '', attempts: [], reqIds: reqIdsOf(test.title, test.annotations) };
    e.attempts.push({ outcome: result.status });
    const skip = test.annotations.find((a) => a.type === 'skip');
    if (result.status === 'skipped' && skip?.description !== undefined) e.skipReason = skip.description;
    this.raw.set(id, e);
  }

  onEnd(): Promise<{ status: FullResult['status'] }> {
    const rawList: RawTest[] = [...this.raw.entries()].map(([testId, v]) => ({ testId, project: v.project, attempts: v.attempts, reqIds: v.reqIds, ...(v.skipReason !== undefined ? { skipReason: v.skipReason } : {}) }));
    // Tests Playwright never ran because a dependency project failed.
    for (const t of this.suite?.allTests() ?? []) {
      const id = this.id(t);
      if (this.raw.has(id)) continue;
      const project = t.parent.project();
      const dep = this.config?.projects.find((p) => p.name === project?.name)?.dependencies[0] ?? 'unknown';
      rawList.push({ testId: id, project: project?.name ?? '', attempts: [{ outcome: 'skipped' }], skipReason: `DEPENDENCY_FAILED:${dep}`, reqIds: reqIdsOf(t.title, t.annotations) });
    }
    const quarantine = readQuarantine(join(this.root, 'quarantine.json'));
    const records = toTestRecords(rawList, quarantine);
    const out = join(this.root, '.output', 'test-records.json');
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(records, null, 2)}\n`);
    const overall = overallResult(records.map((r) => ({ status: r.status, reason: r.reason })));
    return Promise.resolve({ status: overall === 'failed' ? 'failed' : 'passed' });
  }

  printsToStdio(): boolean {
    return false;
  }
}

function readQuarantine(path: string): QuarantineEntry[] {
  try {
    const j = JSON.parse(readFileSync(path, 'utf8')) as { entries?: QuarantineEntry[] };
    return j.entries ?? [];
  } catch {
    return [];
  }
}
