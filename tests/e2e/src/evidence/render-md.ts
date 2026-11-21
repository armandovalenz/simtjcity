import type { Evidence } from './model.js';

/** Human-readable summary. The JSON report is authoritative; this file adds no numbers of its own. */
export function renderEvidenceMd(e: Evidence): string {
  const counts = new Map<string, number>();
  for (const t of e.tests) counts.set(t.status, (counts.get(t.status) ?? 0) + 1);
  const lines = [
    `# E2E evidence ${e.e2eRunId}`,
    '',
    `- Mode: ${e.mode} (${e.environment})`,
    `- Commit: ${e.commitSha}`,
    `- Gate G6: **${e.g6.verdict}**${e.g6.reasons.length > 0 ? ` (${e.g6.reasons.join(', ')})` : ''}`,
    `- Tests: ${[...counts].map(([k, v]) => `${k}=${String(v)}`).join(', ') || 'none'}`,
    `- Redactions: ${String(e.redactions)}`,
    '',
    '| Test | Project | Status | Reason |',
    '|---|---|---|---|',
    ...e.tests.map((t) => `| ${t.testId.replace(/\|/g, '\\|')} | ${t.project} | ${t.status} | ${t.reason ?? ''} |`),
    '',
  ];
  if (e.mode === 'local-fixture') lines.push('_Local_Fixture_Mode: substitutes replace the cloud. This run cannot meet G6._', '');
  return lines.join('\n');
}
