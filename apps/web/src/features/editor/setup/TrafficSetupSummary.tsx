// Edit mode (a scenario version): the existing panel order and focus order stay (2d-editor 15.11).
// Only this collapsed "Traffic setup" summary is added: which traffic the version uses, in words,
// and a button that opens the Advanced section, where the demand revision can be changed.
import { useId, type ReactElement } from 'react';
import { buttonClass } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { revealAdvanced } from '../panels/advanced-id';
import { useEditorState } from '../session/store';
import { BODY_TEXT, MUTED_TEXT } from '../styles';
import { TechnicalDetails } from './TechnicalDetails';
export function TrafficSetupSummary(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const id = useId();
  if (state.mode !== 'version' || state.version === null || state.load.kind !== 'ready') {
    return null;
  }
  const isDefault = state.defaultDemand.versionDemandIsDefault;
  return (
    <details className="min-w-0 shrink-0 rounded-lg border border-line bg-raised p-3 shadow-sm">
      <summary className="cursor-pointer text-sm font-semibold text-on-surface" id={`${id}-s`}>
        {t('editor.setup.edit.heading')}
      </summary>
      <div className="mt-2 flex flex-col gap-2">
        <p className={BODY_TEXT}>
          {isDefault ? t('editor.setup.edit.default') : t('editor.setup.edit.custom')}
        </p>
        <p className={MUTED_TEXT}>{t('editor.demand.assumptionNote')}</p>
        <div>
          <button type="button" className={buttonClass()} onClick={revealAdvanced}>
            {t('editor.setup.edit.open')}
          </button>
        </div>
        <TechnicalDetails>
          <span>
            {t('editor.setup.technical.revision', {
              id: state.version.version.demandRevisionId,
            })}
          </span>
        </TechnicalDetails>
      </div>
    </details>
  );
}
