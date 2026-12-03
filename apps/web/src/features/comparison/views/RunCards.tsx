// "Runs in this comparison" (Requirement 18.2): one card per provenance entry, baseline first, with
// the role, the scenario name, the scenario version and the run ID. Shown in the comparable and the
// "Not compared" state alike. A scenario whose name has not loaded shows its scenarioId.
import type { ComparisonResult } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { useT } from '../../../shared';
import { useRunLabel } from './run-labels';
import { H3_CLASS } from './styles';

export function RunCards({ result }: { readonly result: ComparisonResult }): ReactElement {
  const t = useT();
  const labelOf = useRunLabel();
  return (
    <section aria-labelledby="runs-heading" className="space-y-2">
      <h3 id="runs-heading" className={`${H3_CLASS} mt-0`}>
        {t('comparison.runs.heading')}
      </h3>
      <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2 lg:grid-cols-3">
        {result.provenance.map((p) => {
          const label = labelOf(p.runId);
          return (
            <li
              key={p.runId}
              className="space-y-1 rounded-md border border-line bg-raised px-3 py-2"
              data-run-card={p.runId}
            >
              <p className="m-0 text-xs font-semibold uppercase tracking-wide text-muted">
                {p.role === 'BASELINE'
                  ? t('comparison.runs.baseline')
                  : t('comparison.runs.candidate')}
              </p>
              <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm">
                <dt className="text-muted">{t('comparison.runs.scenario')}</dt>
                <dd className="m-0 break-words font-medium">
                  {label.scenarioName ?? <span className="font-mono text-xs">{p.scenarioId}</span>}
                </dd>
                <dt className="text-muted">{t('comparison.runs.version')}</dt>
                <dd className="m-0 font-mono text-xs leading-5">{p.scenarioVersionId}</dd>
                <dt className="text-muted">{t('comparison.runs.run')}</dt>
                <dd className="m-0 break-all font-mono text-xs leading-5">{p.runId}</dd>
              </dl>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
