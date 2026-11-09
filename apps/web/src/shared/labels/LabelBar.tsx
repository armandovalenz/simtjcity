// Label_Bar (Requirement 9). Text labels from `labels.*`, no dismiss control (9.7).
import type { ReactElement } from 'react';
import { useBusState } from '../events/use-bus';
import { useT } from '../i18n/i18n';
import { deriveLabels, type LabelInputs } from './label-state';

export interface LabelBarProps {
  readonly authenticated: boolean;
  readonly fallbackMode: LabelInputs['fallbackMode'];
}

/** Reads the claims from the installed App_Event_Bus. */
export function LabelBar({ authenticated, fallbackMode }: LabelBarProps): ReactElement {
  const simulatedClaims = useBusState('labels.simulated');
  const dataMode = useBusState('labels.dataMode');
  return (
    <LabelBarView inputs={{ authenticated, fallbackMode, simulatedClaims, dataMode }} />
  );
}

/** Pure view over `LabelInputs`; used by `LabelBar` and by the locale test. */
export function LabelBarView({ inputs }: { readonly inputs: LabelInputs }): ReactElement {
  const t = useT();
  const labels = deriveLabels(inputs);
  return (
    <div
      role="region"
      aria-label={t('labels.barLabel')}
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: '8px 16px',
        color: 'var(--label-fg)',
        background: 'var(--label-bg)',
      }}
    >
      {labels.map((label) => (
        <span key={label.id} data-label-id={label.id} style={{ display: 'flex', gap: '8px' }}>
          {label.labelKey === null ? null : <strong>{t(label.labelKey)}</strong>}
          <span>{t(label.textKey)}</span>
        </span>
      ))}
    </div>
  );
}
