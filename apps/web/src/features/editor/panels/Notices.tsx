// ReadOnlyBanner, RunGateNotice and the disclosure labels (Requirements 6.6, 12.3, 12.4, 15.9,
// 15.14). Text only: no traffic value is ever shown here, and demand is labeled synthetic.
import type { ReactElement } from 'react';
import { useT } from '../../../shared';
import { useEditorState } from '../session/store';

export function ReadOnlyBanner(): ReactElement | null {
  const t = useT();
  const state = useEditorState();
  if (!state.readOnly || state.load.kind !== 'ready') return null;
  return (
    <div>
      <p>{t('editor.readOnly.banner')}</p>
      {state.roleChangedNotice ? <p role="status">{t('editor.readOnly.roleChanged')}</p> : null}
    </div>
  );
}

/** The reason the "Run simulation" control is disabled, as text beside its slot (6.6). */
export function RunGateNotice(): ReactElement | null {
  const t = useT();
  const gate = useEditorState().lastRunGate;
  if (gate === null || !gate.visible || gate.enabled || gate.reason === undefined) return null;
  return (
    <p>
      {gate.reason === 'VALIDATION_ERRORS'
        ? t('editor.runGate.validationErrors')
        : t('editor.runGate.unsavedChanges')}
    </p>
  );
}

export function DisclosureLabels(): ReactElement | null {
  const t = useT();
  const state = useEditorState();
  const version = state.version?.version;
  if (version === undefined) return null;
  return (
    <ul>
      <li>
        {t('editor.disclosure.syntheticDemand', { demandRevisionId: version.demandRevisionId })}
      </li>
      <li>{t('editor.disclosure.notSimulated')}</li>
    </ul>
  );
}
