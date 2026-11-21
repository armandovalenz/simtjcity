// ReadOnlyBanner, RunGateNotice and the disclosure labels (Requirements 6.6, 12.3, 12.4, 15.9,
// 15.14). Text only: no traffic value is ever shown here, and demand is labeled synthetic.
import type { ReactElement } from 'react';
import { Banner, DataChip, useT } from '../../../shared';
import { useEditorState } from '../session/store';

export function ReadOnlyBanner(): ReactElement | null {
  const t = useT();
  const state = useEditorState();
  if (state.mode !== 'version' || !state.readOnly || state.load.kind !== 'ready') return null;
  return (
    <Banner>
      <p className="m-0">{t('editor.readOnly.banner')}</p>
      {state.roleChangedNotice ? (
        <p role="status" className="m-0">
          {t('editor.readOnly.roleChanged')}
        </p>
      ) : null}
    </Banner>
  );
}

/** The reason the "Run simulation" control is disabled, as text beside its slot (6.6). */
export function RunGateNotice(): ReactElement | null {
  const t = useT();
  const gate = useEditorState().lastRunGate;
  if (gate === null || !gate.visible || gate.enabled || gate.reason === undefined) return null;
  return (
    <Banner>
      {gate.reason === 'VALIDATION_ERRORS'
        ? t('editor.runGate.validationErrors')
        : t('editor.runGate.unsavedChanges')}
    </Banner>
  );
}

export function DisclosureLabels(): ReactElement | null {
  const t = useT();
  const state = useEditorState();
  const version = state.version?.version;
  if (version === undefined) return null;
  return (
    <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
      <li>
        <DataChip kind="synthetic" className="normal-case">
          {t('editor.disclosure.syntheticDemand', { demandRevisionId: version.demandRevisionId })}
        </DataChip>
      </li>
      <li>
        <DataChip kind="simulated" className="normal-case">
          {t('editor.disclosure.notSimulated')}
        </DataChip>
      </li>
    </ul>
  );
}
