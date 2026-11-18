// Inspector (Requirements 3.6, 8.6, 15.6, 19.14): type, street name, ID and Effective_Network state
// of the selection, then the editing controls its Control_Permission allows. Read-only roles see
// the details only.
import { BODY_TEXT, PANEL_HEADING, PANEL_SECTION } from '../styles';
import type { ReactElement } from 'react';
import { useT } from '../../../shared';
import { NO_CONTROLS } from '../session/control-permissions';
import { inspectorControls } from '../session/editor-state';
import { useAvailability, useEditorState } from '../session/store';
import { DirectionControls } from './DirectionControls';
import { SignalControls } from './SignalControls';
import { useEffectiveNetwork } from './use-effective';

const DL =
  'm-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm [&>dt]:text-muted [&>dd]:m-0 [&>dd]:break-all [&>dd]:text-on-surface';

export function Inspector(): ReactElement {
  const t = useT();
  const state = useEditorState();
  const availability = useAvailability();
  const eff = useEffectiveNetwork();
  const selection = state.selection;
  const ctx = state.area?.context;
  const heading = (
    <h3 className={PANEL_HEADING} id="ed-inspector-h">
      {t('editor.inspector.heading')}
    </h3>
  );
  if (selection === null || ctx === undefined) {
    return (
      <section className={PANEL_SECTION} aria-labelledby="ed-inspector-h">
        {heading}
        <p className={BODY_TEXT}>{t('editor.inspector.nothingSelected')}</p>
      </section>
    );
  }
  const controls = inspectorControls(
    selection,
    ctx,
    // No editing control while a Proposal_Preview is open (17.10).
    state.preview === null ? availability : NO_CONTROLS,
    state.mode !== 'version',
  );
  let details: ReactElement | null = null;
  if (selection.kind === 'edge') {
    const info = ctx.edges.get(selection.id);
    const direction = eff?.direction.get(selection.id) ?? info?.baseDirection;
    details = (
      <dl className={DL}>
        <dt>{t('editor.inspector.type')}</dt>
        <dd>{t('editor.inspector.typeRoadSegment')}</dd>
        <dt>{t('editor.inspector.streetName')}</dt>
        <dd>{info?.name ?? t('editor.inspector.noName')}</dd>
        <dt>{t('editor.inspector.id')}</dt>
        <dd>{selection.id}</dd>
        <dt>{t('editor.inspector.state')}</dt>
        <dd>
          {direction === 'ONE_WAY_FORWARD'
            ? t('editor.direction.oneWayForward')
            : direction === 'ONE_WAY_REVERSE'
              ? t('editor.direction.oneWayReverse')
              : t('editor.direction.twoWay')}
        </dd>
      </dl>
    );
  } else if (selection.kind === 'junction') {
    const info = ctx.junctions.get(selection.id);
    const phases = eff?.phaseDurations.get(selection.id);
    const cycle = (info?.phases ?? []).reduce(
      (sum, p) => sum + (phases?.get(p.phaseId) ?? p.durationSeconds),
      0,
    );
    details = (
      <dl className={DL}>
        <dt>{t('editor.inspector.type')}</dt>
        <dd>{t('editor.inspector.typeIntersection')}</dd>
        <dt>{t('editor.inspector.id')}</dt>
        <dd>{selection.id}</dd>
        <dt>{t('editor.inspector.state')}</dt>
        <dd>
          {info?.signalized === true
            ? t('editor.inspector.signalized', { seconds: String(cycle) })
            : t('editor.inspector.unsignalized')}
        </dd>
      </dl>
    );
  }
  return (
    <section className={PANEL_SECTION} aria-labelledby="ed-inspector-h">
      {heading}
      {details}
      {controls.note === 'unsignalized' ? (
        <p className={BODY_TEXT}>{t('editor.signal.noSignal')}</p>
      ) : null}
      {controls.note === 'outsideStudyArea' ? (
        <p className={BODY_TEXT}>{t('editor.inspector.outsideStudyArea')}</p>
      ) : null}
      {controls.direction && selection.kind === 'edge' ? (
        <DirectionControls edgeId={selection.id} />
      ) : null}
      {controls.signal && selection.kind === 'junction' ? (
        <SignalControls junctionId={selection.id} />
      ) : null}
    </section>
  );
}
