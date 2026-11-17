// Label_Bar (Requirement 9). Text labels from `labels.*`, no dismiss control (9.7).
import type { ReactElement } from 'react';
import { useBusState } from '../events/use-bus';
import { useT } from '../i18n/i18n';
import { DataChip, type DataChipKind } from '../ui/DataChip';
import { deriveLabels, type LabelInputs, type ShownLabel } from './label-state';

const CHIP_KIND: Readonly<Partial<Record<ShownLabel['id'], DataChipKind>>> = {
  SYNTHETIC_DEMAND: 'synthetic',
  SIMULATED: 'simulated',
  PRECOMPUTED: 'simulated',
  LIVE: 'live',
  REPLAY: 'replay',
};

export interface LabelBarProps {
  readonly authenticated: boolean;
  readonly fallbackMode: LabelInputs['fallbackMode'];
}

/** Reads the claims from the installed App_Event_Bus. */
export function LabelBar({ authenticated, fallbackMode }: LabelBarProps): ReactElement {
  const simulatedClaims = useBusState('labels.simulated');
  const dataMode = useBusState('labels.dataMode');
  return <LabelBarView inputs={{ authenticated, fallbackMode, simulatedClaims, dataMode }} />;
}

/** Pure view over `LabelInputs`; used by `LabelBar` and by the locale test. */
export function LabelBarView({ inputs }: { readonly inputs: LabelInputs }): ReactElement {
  const t = useT();
  const labels = deriveLabels(inputs);
  return (
    <div
      role="region"
      aria-label={t('labels.barLabel')}
      className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line bg-label-bg px-6 py-2 text-xs text-label-fg"
    >
      {labels.map((label) => {
        const kind = CHIP_KIND[label.id];
        return (
          <span key={label.id} data-label-id={label.id} className="flex items-center gap-2">
            {label.labelKey === null ? null : kind === undefined ? (
              <strong>{t(label.labelKey)}</strong>
            ) : (
              <DataChip kind={kind}>
                <strong>{t(label.labelKey)}</strong>
              </DataChip>
            )}
            <span>{t(label.textKey)}</span>
          </span>
        );
      })}
    </div>
  );
}
