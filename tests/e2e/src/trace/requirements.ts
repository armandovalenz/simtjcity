export interface RequirementDef {
  readonly id: string;
  readonly spec: string;
  readonly title: string;
  readonly priority: 'P0' | 'P1' | 'P2' | null;
  readonly file: string;
}

const HEADING = /^### Requirement \d+: (.+) \((REQ-[A-Z0-9-]+-\d{2}), (P\d)\)\s*$/gm;

export function parseRequirementHeadings(spec: string, file: string, text: string): RequirementDef[] {
  const out: RequirementDef[] = [];
  for (const m of text.matchAll(HEADING)) {
    const p = m[3];
    out.push({
      id: m[2] as string,
      spec,
      title: m[1] as string,
      priority: p === 'P0' || p === 'P1' || p === 'P2' ? p : null,
      file,
    });
  }
  return out;
}

const EXCLUDED = ['node_modules/', '.venv/', '.git/', 'tests/e2e/.output/'];
export function isTestFile(path: string): boolean {
  const p = path.replace(/\\/g, '/');
  if (EXCLUDED.some((e) => p.startsWith(e) || p.includes(`/${e}`))) return false;
  const base = p.slice(p.lastIndexOf('/') + 1);
  return base.endsWith('.test.ts') || base.endsWith('.spec.ts') || /^test_.*\.py$/.test(base);
}
