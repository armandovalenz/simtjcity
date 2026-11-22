// Step 3, Entrances and exits (scenario-setup-ux R5). The step shows a summary card; the road by road
// choice ("Enter", "Leave", "Both", "Not used" for each linked road of a place outside the area) is
// in the Entrances and exits dialog. It is a presentation of the same `trafficInputSet` event the
// Traffic_Input_Editor sends (SOURCE, SINK, BOTH, none), under the same permissions
// (`trafficInput.*`). The Advanced section opens the same dialog.
import type { ReactElement } from 'react';
import { useEditorT } from '../../i18n/editor-messages';
import { BODY_TEXT } from '../../styles';
import { EntrancesCard } from '../entrances/EntrancesCard';
import { TechnicalDetails } from '../TechnicalDetails';

export function EntrancesStep(): ReactElement {
  const t = useEditorT();
  return (
    <>
      <p className={BODY_TEXT}>{t('editor.setup.entrances.lead')}</p>
      <EntrancesCard inStep />
      <TechnicalDetails>
        <span>{t('editor.setup.technical.gateways')}</span>
      </TechnicalDetails>
    </>
  );
}
