// Edit mode (scenario-setup-ux R1.9): the editing panels stay as they are, and the Setup_Flow is
// not shown expanded. A collapsed "Traffic setup" summary names the traffic setup this scenario
// version uses (synthetic) and opens the Setup_Panel on request.
import { useState, type ReactElement } from 'react';
import { useT } from '../../../shared';
import { useEditorState } from '../session/store';
import { SetupPanel } from './SetupPanel';
import { TechnicalDetails } from './TechnicalDetails';
export function TrafficSetupSummary(): ReactElement | null {
  const t = useT();
  const version = useEditorState().version?.version;
  const [open, setOpen] = useState(false);
  if (version === undefined) return null;
  return (
    <section aria-label={t('editor.setup.edit.summary')}>
      <p>{t('editor.setup.edit.labeled', { label: t('labels.syntheticDemand') })}</p>
      <TechnicalDetails>
        <p>{t('editor.setup.edit.demand', { demandRevisionId: version.demandRevisionId })}</p>
      </TechnicalDetails>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        {open ? t('editor.setup.edit.close') : t('editor.setup.edit.open')}
      </button>
      {open ? <SetupPanel mode="edit" /> : null}
    </section>
  );
}
