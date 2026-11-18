// A displayed report (Requirements 17.5 to 17.9, 17.18). The AI label stays above the narrative, so
// AI-written text is never presented as a measurement; the Findings are the stored computed numbers
// and use one class whatever the outcome. AI text containing banned wording is withheld.
import type { ReactElement } from 'react';
import { useT } from '../../../shared';
import { CELL_CLASS } from '../views/styles';
import type { ReportView as ReportViewModel, WithheldField } from './report-view';

export interface ReportViewProps {
  readonly view: ReportViewModel;
  /** Moves focus to the column header of a run in the Comparison_Table (SC-14). */
  readonly onEvidence: (runId: string) => void;
}

function Text(props: {
  readonly field: WithheldField;
  readonly text: string;
  readonly withheld: readonly WithheldField[];
}): ReactElement {
  const t = useT();
  return <>{props.withheld.includes(props.field) ? t('evaluation.withheld') : props.text}</>;
}

export function ReportView({ view, onEvidence }: ReportViewProps): ReactElement {
  const t = useT();
  const w = view.withheld;
  return (
    <article aria-labelledby="evaluation-report-heading" className="space-y-4 text-sm">
      <h4 id="evaluation-report-heading" className="m-0 text-base">
        {t('evaluation.narrativeHeading')}
      </h4>
      <p className="m-0 inline-block rounded-sm border border-label-fg bg-label-bg px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-label-fg">
        {t(view.label)}
      </p>
      {view.demandKind ? (
        <p className="m-0 border-l-4 border-synthetic-fg bg-synthetic-bg px-3 py-2 text-synthetic-fg">
          {t('evaluation.demandKind')}
        </p>
      ) : null}
      {view.comparable ? null : (
        <p
          role="note"
          className="m-0 border-l-4 border-danger-text bg-sunken px-3 py-2 font-semibold"
        >
          {t('evaluation.notComparable')}
        </p>
      )}
      <p className="m-0">
        <Text field="narrative" text={view.narrative} withheld={w} />
      </p>
      <section aria-labelledby="evaluation-versions-heading">
        <h5 id="evaluation-versions-heading" className="mb-1 mt-0 text-sm">
          {t('evaluation.versionsHeading')}
        </h5>
        <ul className="m-0 list-disc space-y-1 pl-5">
          {view.baselineScenarioVersionId === null ? null : (
            <li>
              {t('evaluation.baselineVersion', {
                runId: view.baselineRunId,
                scenarioVersionId: view.baselineScenarioVersionId,
              })}
            </li>
          )}
          {view.candidates.map((c) =>
            c.scenarioVersionId === null ? null : (
              <li key={c.runId}>
                {t('evaluation.candidateVersion', {
                  runId: c.runId,
                  scenarioVersionId: c.scenarioVersionId,
                })}
              </li>
            ),
          )}
        </ul>
      </section>
      {view.findings.length > 0 ? (
        <section aria-labelledby="evaluation-findings-heading">
          <h5 id="evaluation-findings-heading" className="mb-1 mt-0 text-sm">
            {t('evaluation.findingsHeading')}
          </h5>
          <ul className="m-0 list-disc space-y-1 pl-5">
            {view.findings.map((f) => (
              <li
                key={`${f.candidateRunId}-${f.metric}`}
                className={`${CELL_CLASS} text-left tabular-nums`}
              >
                {t('evaluation.finding', {
                  metric: f.metricLabel,
                  runId: f.candidateRunId,
                  baseline: f.baseline,
                  candidate: f.candidate,
                  delta: f.delta,
                  outcome: f.outcome ?? '',
                })}{' '}
                <span>{t('evaluation.evidenceLabel')}</span>{' '}
                {f.evidence.map((e) => (
                  <a
                    key={e.runId}
                    className="mr-2 font-mono text-primary underline underline-offset-2"
                    href={e.href}
                    onClick={(ev) => {
                      ev.preventDefault();
                      onEvidence(e.runId);
                    }}
                  >
                    {e.runId}
                  </a>
                ))}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {view.comparabilityNotes.length > 0 ? (
        <section aria-labelledby="evaluation-notes-heading">
          <h5 id="evaluation-notes-heading" className="mb-1 mt-0 text-sm">
            {t('evaluation.comparabilityNotesHeading')}
          </h5>
          <ul className="m-0 list-disc space-y-1 pl-5">
            {view.comparabilityNotes.map((n, i) => (
              <li key={`n-${String(i)}`}>
                <Text field={`comparabilityNotes.${String(i)}`} text={n} withheld={w} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section aria-labelledby="evaluation-limitations-heading">
        <h5 id="evaluation-limitations-heading" className="mb-1 mt-0 text-sm">
          {t('evaluation.limitationsHeading')}
        </h5>
        <ul className="m-0 list-disc space-y-1 pl-5">
          {view.limitations.map((n, i) => (
            <li key={`l-${String(i)}`}>
              <Text field={`limitations.${String(i)}`} text={n} withheld={w} />
            </li>
          ))}
        </ul>
      </section>
      {view.caveats.length > 0 ? (
        <section aria-labelledby="evaluation-caveats-heading">
          <h5 id="evaluation-caveats-heading" className="mb-1 mt-0 text-sm">
            {t('evaluation.caveatsHeading')}
          </h5>
          <ul className="m-0 list-disc space-y-1 pl-5">
            {view.caveats.map((n, i) => (
              <li key={`c-${String(i)}`}>
                <Text field={`caveats.${String(i)}`} text={n} withheld={w} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {view.recommendation === '' ? null : (
        <section aria-labelledby="evaluation-recommendation-heading">
          <h5 id="evaluation-recommendation-heading" className="mb-1 mt-0 text-sm">
            {t('evaluation.recommendationHeading')}
          </h5>
          <p className="m-0">
            <Text field="recommendation" text={view.recommendation} withheld={w} />
          </p>
        </section>
      )}
    </article>
  );
}
