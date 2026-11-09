// Label derivation (Requirements 9.1 to 9.4). Pure; the order is fixed.
import type { DataModeClaims, DataModeValue } from '../events/event-map';
import type { MessageKey } from '../i18n/i18n';
import { LIVE, NO_RUN, PRECOMPUTED, REPLAY, SIMULATED, SYNTHETIC_DEMAND } from './label-ids';

export type { DataModeClaims, DataModeValue };

export interface LabelInputs {
  authenticated: boolean;
  fallbackMode: 'off' | 'precomputed';
  simulatedClaims: readonly string[];
  dataMode: DataModeClaims;
}

export interface ShownLabel {
  id: typeof SYNTHETIC_DEMAND | typeof SIMULATED | typeof PRECOMPUTED | DataModeValue;
  /** `null` when the label has only an explanatory text (`NO_RUN`). */
  labelKey: MessageKey | null;
  textKey: MessageKey;
}

const SYNTHETIC: ShownLabel = {
  id: SYNTHETIC_DEMAND,
  labelKey: 'labels.syntheticDemand',
  textKey: 'labels.syntheticDemandText',
};
const PRECOMPUTED_LABEL: ShownLabel = {
  id: PRECOMPUTED,
  labelKey: 'labels.precomputed',
  textKey: 'labels.precomputedText',
};
const SIMULATED_LABEL: ShownLabel = {
  id: SIMULATED,
  labelKey: 'labels.simulated',
  textKey: 'labels.simulatedText',
};
const DATA_MODE_LABELS: Readonly<Record<DataModeValue, ShownLabel>> = {
  [LIVE]: { id: LIVE, labelKey: 'labels.live', textKey: 'labels.liveText' },
  [REPLAY]: { id: REPLAY, labelKey: 'labels.replay', textKey: 'labels.replayText' },
  [NO_RUN]: { id: NO_RUN, labelKey: null, textKey: 'labels.noRun' },
};

/** Order: SYNTHETIC_DEMAND, PRECOMPUTED, SIMULATED, then at most one data mode (playback wins). */
export function deriveLabels(inputs: LabelInputs): ShownLabel[] {
  const shown: ShownLabel[] = [];
  if (inputs.authenticated) shown.push(SYNTHETIC);
  if (inputs.authenticated && inputs.fallbackMode === 'precomputed') shown.push(PRECOMPUTED_LABEL);
  if (inputs.simulatedClaims.length > 0) shown.push(SIMULATED_LABEL);
  const mode = inputs.dataMode.playback ?? inputs.dataMode.realtime;
  if (mode !== null) shown.push(DATA_MODE_LABELS[mode]);
  return shown;
}
