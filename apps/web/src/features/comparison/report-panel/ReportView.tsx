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
    <article aria-labelledby="evaluation-report-heading">
      <h4 id="evaluation-report-heading">{t('evaluation.narrativeHeading')}</h4>
      <p>{t(view.label)}</p>
      {view.demandKind ? <p>{t('evaluation.demandKind')}</p> : null}
      {view.comparable ? null : <p role="note">{t('evaluation.notComparable')}</p>}
      <p>
        <Text field="narrative" text={view.narrative} withheld={w} />
      </p>
      <section aria-labelledby="evaluation-versions-heading">
        <h5 id="evaluation-versions-heading">{t('evaluation.versionsHeading')}</h5>
        <ul>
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
          <h5 id="evaluation-findings-heading">{t('evaluation.findingsHeading')}</h5>
          <ul>
            {view.findings.map((f) => (
              <li key={`${f.candidateRunId}-${f.metric}`} className={CELL_CLASS}>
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
          <h5 id="evaluation-notes-heading">{t('evaluation.comparabilityNotesHeading')}</h5>
          <ul>
            {view.comparabilityNotes.map((n, i) => (
              <li key={`n-${String(i)}`}>
                <Text field={`comparabilityNotes.${String(i)}`} text={n} withheld={w} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section aria-labelledby="evaluation-limitations-heading">
        <h5 id="evaluation-limitations-heading">{t('evaluation.limitationsHeading')}</h5>
        <ul>
          {view.limitations.map((n, i) => (
            <li key={`l-${String(i)}`}>
              <Text field={`limitations.${String(i)}`} text={n} withheld={w} />
            </li>
          ))}
        </ul>
      </section>
      {view.caveats.length > 0 ? (
        <section aria-labelledby="evaluation-caveats-heading">
          <h5 id="evaluation-caveats-heading">{t('evaluation.caveatsHeading')}</h5>
          <ul>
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
          <h5 id="evaluation-recommendation-heading">{t('evaluation.recommendationHeading')}</h5>
          <p>
            <Text field="recommendation" text={view.recommendation} withheld={w} />
          </p>
        </section>
      )}
    </article>
  );
}
