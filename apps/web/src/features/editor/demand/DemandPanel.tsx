// The demand panel (Requirements 21 to 24): the sticky Synthetic_Demand_Banner first, then the
// Traffic_Input_Editor, the OD_Table_Editor, the build controls, the Desire_Line_Table and, in a
// scenario version, the Demand_Switch_Control. Every role sees the banner and the read-only views.
// In Area_Mode the Setup_Panel steps mount the parts themselves (`parts`), so each component exists
// once; a version keeps the whole panel.
import { PANEL_HEADING, PANEL_SECTION } from '../styles';
import type { ReactElement } from 'react';
import { ErrorMessage } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { useEditorState } from '../session/store';
import { DemandBuildPanel } from './DemandBuildPanel';
import { DemandSwitchControl } from './DemandSwitchControl';
import { DesireLineTable } from './DesireLineTable';
import { OdTableEditor } from './OdTableEditor';
import { SyntheticDemandBanner } from './SyntheticDemandBanner';
import { TrafficInputEditor } from './TrafficInputEditor';
export type DemandPart = 'banner' | 'loadError' | 'traffic' | 'od' | 'build' | 'desire' | 'switch';
const ALL_PARTS: readonly DemandPart[] = [
  'banner',
  'loadError',
  'traffic',
  'od',
  'build',
  'desire',
  'switch',
];
export function DemandPanel(props: {
  readonly parts?: readonly DemandPart[];
}): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  if (state.load.kind !== 'ready') return null;
  const parts = props.parts ?? ALL_PARTS;
  const has = (p: DemandPart): boolean => parts.includes(p);
  const showDraft = state.demand.draft !== null && !state.zones.networkMismatch;
  return (
    <section className={`${PANEL_SECTION} relative`} aria-labelledby="ed-demand-h">
      <h3 className={PANEL_HEADING} id="ed-demand-h">
        {t('editor.demand.heading')}
      </h3>
      {has('banner') ? <SyntheticDemandBanner sticky={false} /> : null}
      {has('loadError') && state.demand.loadError !== null ? (
        <>
          <p>{t('editor.demand.loadFailed')}</p>
          <ErrorMessage error={state.demand.loadError} />
        </>
      ) : null}
      {showDraft ? (
        <>
          {has('traffic') ? <TrafficInputEditor /> : null}
          {has('od') ? <OdTableEditor /> : null}
          {has('build') ? <DemandBuildPanel /> : null}
          {has('desire') ? <DesireLineTable /> : null}
        </>
      ) : null}
      {has('switch') ? <DemandSwitchControl /> : null}
    </section>
  );
}
