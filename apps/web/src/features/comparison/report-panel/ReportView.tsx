// A displayed report, the content of the Report_Viewer (Requirements 17.5 to 17.9, 17.18, 18.2).
// The AI label stays above the narrative, so AI-written text is never presented as a measurement.
// The narrative is split into paragraphs on blank lines and rendered as text, never as HTML. The
// Findings are a table of the stored computed numbers in D-02 order, with display rounding only
// (17.5); IMPROVED and REGRESSED rows sit in the same table with the same class (17.7). AI text
// containing banned wording is withheld.
import type { ReactElement } from 'react';
import { useT } from '../../../shared';
import { useRunLabel } from '../views/run-labels';
import {
  CAPTION_CLASS,
  CELL_CLASS,
  ROW_CLASS,
  ROW_HEADER_CLASS,
  TABLE_CLASS,
  TABLE_WRAP_CLASS,
  TEXT_CELL_CLASS,
  TH_CLASS,
  TH_NUM_CLASS,
} from '../views/styles';
import {
  findingsInD02Order,
  paragraphsOf,
  type ReportView as ReportViewModel,
  type WithheldField,
} from './report-view';

export interface ReportViewProps {
  readonly view: ReportViewModel;
  /**
   * An evidence link was activated. The Report_Panel closes the Report_Viewer, then moves focus to
   * the run's column header in the Comparison_Table (SC-14).
   */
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

const H4 = 'mb-1 mt-0 text-sm';

export function ReportView({ view, onEvidence }: ReportViewProps): ReactElement {
  const t = useT();
  const labelOf = useRunLabel();
  const w = view.withheld;
  const findings = findingsInD02Order(view.findings);
  const baselineLabel = labelOf(view.baselineRunId);
  return (
    <article aria-labelledby="evaluation-report-heading" className="space-y-4 text-sm">
      <h3 id="evaluation-report-heading" className="m-0 text-base">
        {t('evaluation.narrativeHeading')}
      </h3>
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
      <div className="max-w-prose space-y-3" data-narrative="">
        {w.includes('narrative') ? (
          <p className="m-0">{t('evaluation.withheld')}</p>
        ) : (
          paragraphsOf(view.narrative).map((p, i) => (
            <p key={`p-${String(i)}`} className="m-0 whitespace-pre-line">
              {p}
            </p>
          ))
        )}
      </div>
      <section aria-labelledby="evaluation-versions-heading">
        <h4 id="evaluation-versions-heading" className={H4}>
          {t('evaluation.versionsHeading')}
        </h4>
        <ul className="m-0 list-disc space-y-1 pl-5">
          {view.baselineScenarioVersionId === null ? null : (
            <li>
              {baselineLabel.named
                ? t('evaluation.baselineVersionNamed', {
                    label: baselineLabel.label,
                    runId: view.baselineRunId,
                  })
                : t('evaluation.baselineVersion', {
                    runId: view.baselineRunId,
                    scenarioVersionId: view.baselineScenarioVersionId,
                  })}
            </li>
          )}
          {view.candidates.map((c) => {
            if (c.scenarioVersionId === null) return null;
            const label = labelOf(c.runId);
            return (
              <li key={c.runId}>
                {label.named
                  ? t('evaluation.candidateVersionNamed', { label: label.label, runId: c.runId })
                  : t('evaluation.candidateVersion', {
                      runId: c.runId,
                      scenarioVersionId: c.scenarioVersionId,
                    })}
              </li>
            );
          })}
        </ul>
      </section>
      {findings.length > 0 ? (
        <section aria-labelledby="evaluation-findings-heading" className="space-y-1">
          <h4 id="evaluation-findings-heading" className={H4}>
            {t('evaluation.findingsHeading')}
          </h4>
          <div className={TABLE_WRAP_CLASS}>
            <table className={TABLE_CLASS}>
              <caption className={`${CAPTION_CLASS} text-sm`}>
                {t('evaluation.findings.caption')}
              </caption>
              <thead>
                <tr>
                  <th scope="col" className={TH_CLASS}>
                    {t('evaluation.findings.metric')}
                  </th>
                  <th scope="col" className={TH_CLASS}>
                    {t('evaluation.findings.candidate')}
                  </th>
                  <th scope="col" className={TH_NUM_CLASS}>
                    {t('evaluation.findings.baselineValue')}
                  </th>
                  <th scope="col" className={TH_NUM_CLASS}>
                    {t('evaluation.findings.candidateValue')}
                  </th>
                  <th scope="col" className={TH_NUM_CLASS}>
                    {t('evaluation.findings.delta')}
                  </th>
                  <th scope="col" className={TH_NUM_CLASS}>
                    {t('evaluation.findings.outcome')}
                  </th>
                  <th scope="col" className={TH_CLASS}>
                    {t('evaluation.evidenceLabel')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {findings.map((f) => (
                  <tr
                    key={`${f.candidateRunId}-${f.metric}`}
                    className={ROW_CLASS}
                    data-finding={f.metric}
                  >
                    <th scope="row" className={ROW_HEADER_CLASS}>
                      {f.metricLabel}
                    </th>
                    <td className={`${TEXT_CELL_CLASS} break-words`}>
                      {labelOf(f.candidateRunId).label}
                    </td>
                    <td className={CELL_CLASS}>{f.baseline}</td>
                    <td className={CELL_CLASS}>{f.candidate}</td>
                    <td className={CELL_CLASS}>{f.delta}</td>
                    <td className={CELL_CLASS}>{f.outcome ?? ''}</td>
                    <td className={TEXT_CELL_CLASS}>
                      {f.evidence.map((e) => (
                        <a
                          key={e.runId}
                          className="mr-2 font-mono text-xs text-primary underline underline-offset-2"
                          href={e.href}
                          onClick={(ev) => {
                            ev.preventDefault();
                            onEvidence(e.runId);
                          }}
                        >
                          {e.runId}
                        </a>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
      {view.comparabilityNotes.length > 0 ? (
        <section aria-labelledby="evaluation-notes-heading">
          <h4 id="evaluation-notes-heading" className={H4}>
            {t('evaluation.comparabilityNotesHeading')}
          </h4>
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
        <h4 id="evaluation-limitations-heading" className={H4}>
          {t('evaluation.limitationsHeading')}
        </h4>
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
          <h4 id="evaluation-caveats-heading" className={H4}>
            {t('evaluation.caveatsHeading')}
          </h4>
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
          <h4 id="evaluation-recommendation-heading" className={H4}>
            {t('evaluation.recommendationHeading')}
          </h4>
          <p className="m-0">
            <Text field="recommendation" text={view.recommendation} withheld={w} />
          </p>
        </section>
      )}
    </article>
  );
}
