// "Request evaluation" with its language and goal selectors (Requirements 17.12 to 17.14). Rendered
// only when the Role holds `evaluation.request`; the Evaluation_API still decides every request.
import { PLANNING_GOALS, type PlanningGoal } from '@simtj/contracts';
import { useId, useState, type ReactElement } from 'react';
import { Button, CONTROL_CLASS, useT } from '../../../shared';
import type { Locale } from '../../../shared/i18n/locale';

export interface RequestChoice {
  readonly locale: Locale;
  readonly goal: PlanningGoal | null;
}

export interface RequestControlsProps {
  readonly localeDefault: Locale;
  readonly busy: boolean;
  readonly onRequest: (choice: RequestChoice) => void;
}

const LOCALES: readonly Locale[] = ['en-US', 'es-MX'];

export function RequestControls({
  localeDefault,
  busy,
  onRequest,
}: RequestControlsProps): ReactElement {
  const t = useT();
  const localeId = useId();
  const goalId = useId();
  const [locale, setLocale] = useState<Locale>(localeDefault);
  const [goal, setGoal] = useState<PlanningGoal | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={localeId} className="text-sm font-medium">
        {t('evaluation.localeLabel')}
      </label>
      <select
        id={localeId}
        className={CONTROL_CLASS}
        value={locale}
        onChange={(e) => {
          setLocale(e.target.value === 'es-MX' ? 'es-MX' : 'en-US');
        }}
      >
        {LOCALES.map((l) => (
          <option key={l} value={l}>
            {t(`evaluation.locales.${l}`)}
          </option>
        ))}
      </select>
      <label htmlFor={goalId} className="text-sm font-medium">
        {t('evaluation.goalLabel')}
      </label>
      <select
        id={goalId}
        className={CONTROL_CLASS}
        value={goal ?? ''}
        onChange={(e) => {
          setGoal(PLANNING_GOALS.find((g) => g === e.target.value) ?? null);
        }}
      >
        <option value="">{t('evaluation.noGoal')}</option>
        {PLANNING_GOALS.map((g) => (
          <option key={g} value={g}>
            {t(`evaluation.goals.${g}`)}
          </option>
        ))}
      </select>
      <Button
        variant="primary"
        icon="activity"
        disabled={busy}
        onClick={() => {
          onRequest({ locale, goal });
        }}
      >
        {t('evaluation.requestButton')}
      </Button>
    </div>
  );
}
