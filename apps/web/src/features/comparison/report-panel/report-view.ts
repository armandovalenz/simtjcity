// Report view and summary rows (Requirements 17.3, 17.5 to 17.9, 17.18). Pure. A Finding's numbers
// are copied from the stored report and only formatted (display rounding in `model/format.ts`);
// nothing here computes a delta, a percent or an outcome.
import { D02_METRICS } from '@simtj/contracts';
import type {
  D02Metric,
  EvaluationReport,
  EvaluationReportSummary,
  PlanningGoal,
} from '@simtj/contracts';
import type { Locale } from '../../../shared/i18n/locale';
import type { MessageKey } from '../../../shared/i18n/i18n';
import { formatDateTime } from '../../../shared/i18n/format';
import {
  formatDelta,
  formatMetric,
  metricLabelKey,
  outcomeLabelKey,
  unitOfMetric,
  type Translator,
} from '../model/format';
import { bannedPhrasesIn } from '../model/banned-phrases';

type RunId = EvaluationReport['baselineRunId'];

export interface FindingView {
  readonly metric: D02Metric;
  readonly metricLabel: string;
  readonly candidateRunId: RunId;
  readonly baseline: string;
  readonly candidate: string;
  readonly delta: string;
  /** "Better", "Worse" or "No change" from `comparison.outcome.*`; `null` when the report has none. */
  readonly outcome: string | null;
  readonly evidence: readonly { readonly runId: RunId; readonly href: `#run-${string}` }[];
}

/** Which AI-written fields contained a Banned_Wording_List phrase and must not be displayed. */
export type WithheldField =
  | 'narrative'
  | 'recommendation'
  | `limitations.${string}`
  | `caveats.${string}`
  | `comparabilityNotes.${string}`;

export interface ReportView {
  readonly label: MessageKey;
  readonly comparisonId: EvaluationReport['comparisonId'];
  readonly baselineRunId: RunId;
  readonly baselineScenarioVersionId: string | null;
  readonly candidates: readonly {
    readonly runId: RunId;
    readonly scenarioVersionId: string | null;
  }[];
  readonly demandKind: boolean;
  readonly comparable: boolean;
  readonly findings: readonly FindingView[];
  readonly comparabilityNotes: readonly string[];
  readonly narrative: string;
  readonly limitations: readonly string[];
  readonly caveats: readonly string[];
  readonly recommendation: string;
  readonly withheld: readonly WithheldField[];
}

export function buildReportView(r: EvaluationReport, t: Translator, locale: Locale): ReportView {
  const versionOf = new Map(
    (r.scenarioVersionIds ?? []).map((e) => [e.runId, e.scenarioVersionId] as const),
  );
  const findings: FindingView[] = r.comparable
    ? r.findings.map((f) => {
        const unit = unitOfMetric(f.metric);
        return {
          metric: f.metric,
          metricLabel: t(metricLabelKey(f.metric)),
          candidateRunId: f.candidateRunId,
          baseline: formatMetric(f.baseline, unit, locale, t),
          candidate: formatMetric(f.candidate, unit, locale, t),
          delta: formatDelta(f.delta, unit, locale, t),
          outcome: f.outcome === undefined ? null : t(outcomeLabelKey(f.outcome)),
          evidence: f.evidenceRunIds.map((runId) => ({
            runId,
            href: `#run-${runId}` as const,
          })),
        };
      })
    : [];
  const notes = [...(r.comparabilityNotes ?? [])];
  const caveats = [...(r.caveats ?? [])];
  const limitations = [...r.limitations];
  const recommendation = r.recommendation ?? '';
  const textLocale = r.locale ?? locale;
  const hit = (text: string): boolean => bannedPhrasesIn(textLocale, text).length > 0;
  const withheld: WithheldField[] = [];
  if (hit(r.narrative)) withheld.push('narrative');
  if (hit(recommendation)) withheld.push('recommendation');
  limitations.forEach((x, i) => hit(x) && withheld.push(`limitations.${String(i)}`));
  caveats.forEach((x, i) => hit(x) && withheld.push(`caveats.${String(i)}`));
  notes.forEach((x, i) => hit(x) && withheld.push(`comparabilityNotes.${String(i)}`));
  return {
    label: 'evaluation.label',
    comparisonId: r.comparisonId,
    baselineRunId: r.baselineRunId,
    baselineScenarioVersionId: versionOf.get(r.baselineRunId) ?? null,
    candidates: r.comparisonRunIds.map((runId) => ({
      runId,
      scenarioVersionId: versionOf.get(runId) ?? null,
    })),
    demandKind: r.comparisonKind === 'DEMAND',
    comparable: r.comparable,
    findings,
    comparabilityNotes: notes,
    narrative: r.narrative,
    limitations,
    caveats,
    recommendation,
    withheld,
  };
}

/**
 * The Findings in D-02 metric order for the Report_Viewer table; within one metric they keep report
 * order. Nothing is dropped, so REGRESSED and IMPROVED stay in the same table (17.7).
 */
export function findingsInD02Order(findings: readonly FindingView[]): FindingView[] {
  return D02_METRICS.flatMap((m) => findings.filter((f) => f.metric === m));
}

/** AI text split on blank lines into paragraphs, rendered as text and never as HTML. */
export function paragraphsOf(text: string): string[] {
  return text
    .split(/\n\s*\n/u)
    .map((p) => p.trim())
    .filter((p) => p !== '');
}

export interface SummaryRow {
  readonly requestId: EvaluationReportSummary['requestId'];
  readonly reportId: EvaluationReportSummary['reportId'];
  readonly goal: PlanningGoal | null;
  readonly goalLabel: string;
  readonly localeLabel: string;
  readonly createdAt: string;
}

/** One row per summary in the returned order; `createdAt` in `America/Tijuana` (17.3). */
export function buildSummaryRows(
  list: readonly EvaluationReportSummary[],
  t: Translator,
  locale: Locale,
): SummaryRow[] {
  return list.map((s) => ({
    requestId: s.requestId,
    reportId: s.reportId,
    goal: s.goal,
    goalLabel: s.goal === null ? t('evaluation.noGoal') : t(`evaluation.goals.${s.goal}`),
    localeLabel: t(`evaluation.locales.${s.locale}`),
    createdAt: formatDateTime(locale, s.createdAt),
  }));
}
