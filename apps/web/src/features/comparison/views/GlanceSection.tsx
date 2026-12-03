// "At a glance" (Requirements 18.3, 18.4, 9.6, 9.7, 11.3): one compact card per D-02 metric in D-02
// order, one row of cards per candidate. The outcome text "Better", "Worse" or "No change" has one
// font size and weight for every outcome; the card color only adds to that text.
import type { DeltaEntry } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { useT } from '../../../shared';
import type { GlanceGroup } from '../model/glance';
import { useRunLabel } from './run-labels';
import { H3_CLASS } from './styles';

const CARD_TONE: Readonly<Record<DeltaEntry['outcome'], string>> = {
  IMPROVED: 'border-success-container bg-success-container text-on-success-container',
  REGRESSED: 'border-danger-container bg-danger-container text-on-danger-container',
  UNCHANGED: 'border-line bg-sunken text-on-surface',
};

/** One class for every outcome text (9.6). */
const OUTCOME_TEXT_CLASS = 'text-base font-semibold';

export function GlanceSection({
  groups,
}: {
  readonly groups: readonly GlanceGroup[];
}): ReactElement {
  const t = useT();
  const labelOf = useRunLabel();
  const many = groups.length > 1;
  return (
    <section aria-labelledby="glance-heading" className="space-y-3">
      <h3 id="glance-heading" className={`${H3_CLASS} mt-0`}>
        {t('comparison.glance.heading')}
      </h3>
      {groups.map((group) => (
        <div key={group.candidateRunId} className="space-y-2" data-glance={group.candidateRunId}>
          {many ? <h4 className="m-0 text-sm">{labelOf(group.candidateRunId).label}</h4> : null}
          <p className="m-0 text-sm text-muted">{group.countsText}</p>
          <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2 lg:grid-cols-5">
            {group.cards.map((card) => (
              <li
                key={card.metric}
                className={`space-y-1 rounded-md border px-3 py-2 ${CARD_TONE[card.outcome]}`}
              >
                <p className="m-0 text-sm font-medium">{card.metricLabel}</p>
                <p className="m-0 flex flex-wrap items-baseline gap-x-2 tabular-nums">
                  <span className={OUTCOME_TEXT_CLASS}>{card.percentText}</span>
                  <span className={OUTCOME_TEXT_CLASS} data-outcome-text="">
                    {card.outcomeText}
                  </span>
                </p>
                <p className="m-0 text-xs tabular-nums">{card.changeText}</p>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
