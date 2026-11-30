// Inspector (Requirements 3.6, 8.6, 15.6, 19.14): type, street name, ID and Effective_Network state
// of the selection, then the editing controls its Control_Permission allows. Read-only roles see
// the details only.
import {
  BODY_TEXT,
  BULLET_LIST,
  MUTED_TEXT,
  PANEL_HEADING,
  PANEL_SUBHEADING,
  PANEL_SECTION,
} from '../styles';
import { useMemo, type ReactElement } from 'react';
import { buttonClass, useT } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { EditorDialog, useDialogHost } from '../shared-ui/EditorDialog';
import { connectionText, junctionTypeText, laneText } from '../map/lane-text';
import { useGeometryIndex } from '../map/use-geometry-index';
import type { NetworkLane } from '../map/network-geometry';
import { NO_CONTROLS } from '../session/control-permissions';
import { inspectorControls } from '../session/editor-state';
import { useAvailability, useEditorState } from '../session/store';
import { DirectionControls } from './DirectionControls';
import { SignalControls } from './SignalControls';
import { SignalToggle } from './SignalToggle';
import { useEffectiveNetwork } from './use-effective';

const MAX_CONNECTION_ROWS = 40;
// Two-column label-over-value cards of the mockup's "baseline" block (design/screens/02).
const DL =
  'm-0 grid min-w-0 grid-cols-2 gap-x-4 gap-y-3 rounded-md bg-sunken p-3 text-sm [&_dt]:text-xs [&_dt]:text-muted [&_dd]:m-0 [&_dd]:min-w-0 [&_dd]:break-words [&_dd]:[overflow-wrap:anywhere] [&_dd]:font-medium [&_dd]:text-on-surface';

const INLINE_LANES = 3;
/** The lanes of the selected road segment: inline when there are up to three, else in a dialog. */
function LaneLists(props: {
  readonly groups: ReadonlyArray<{ id: string; lanes: readonly NetworkLane[] }>;
}): ReactElement | null {
  const te = useEditorT();
  const host = useDialogHost<{ readonly rowKey: string | null }>(
    'lanes',
    te('editor.inspector.lanesDialogTitle'),
    (rowKey) => ({ rowKey }),
  );
  const laneGroups = props.groups;
  const total = laneGroups.reduce((n, g) => n + g.lanes.length, 0);
  if (total === 0) return null;
  const lists = (
    <>
      {laneGroups.map((group) => (
        <div key={group.id}>
          {laneGroups.length > 1 ? (
            <p className={MUTED_TEXT} aria-hidden="true">
              {te('editor.inspector.laneGroup', { id: group.id })}
            </p>
          ) : null}
          <ul
            className={BULLET_LIST}
            aria-label={
              laneGroups.length > 1
                ? te('editor.inspector.laneGroup', { id: group.id })
                : te('editor.inspector.laneList')
            }
          >
            {group.lanes.map((lane) => (
              <li key={lane.laneId}>{laneText(lane, te)}</li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
  if (total <= INLINE_LANES) return lists;
  return (
    <div className="flex flex-col gap-2">
      <p className={BODY_TEXT} data-testid="lanes-summary">
        {te('editor.inspector.lanesSummary', { count: String(total) })}
      </p>
      <div>
        <button
          ref={host.openerRef}
          type="button"
          className={buttonClass()}
          onClick={() => {
            host.tryOpen({ rowKey: null });
          }}
        >
          {te('editor.inspector.viewAllLanes')}
        </button>
      </div>
      {host.open === null ? null : (
        <EditorDialog
          name="lanes"
          title={te('editor.inspector.lanesDialogTitle')}
          onClose={host.close}
        >
          {lists}
        </EditorDialog>
      )}
    </div>
  );
}
export function Inspector(): ReactElement {
  const t = useT();
  const te = useEditorT();
  const geometry = useGeometryIndex();
  const state = useEditorState();
  const roads = state.area?.roads;
  // Lane counts from the roads artifact, for revisions without the SUMO geometry.
  const laneCounts = useMemo(() => {
    const out = new Map<string, number>();
    for (const f of roads?.features ?? []) {
      if (f.properties.kind === 'edge') out.set(f.id, f.properties.laneCount);
    }
    return out;
  }, [roads]);
  const availability = useAvailability();
  const eff = useEffectiveNetwork();
  const selection = state.selection;
  const ctx = state.area?.context;
  const heading = (
    <div>
      <p className="m-0 text-xs font-semibold uppercase tracking-wide text-muted">
        {te('editor.v3.inspector.eyebrow')}
      </p>
      <h3 className={PANEL_HEADING} id="ed-inspector-h">
        {t('editor.inspector.heading')}
      </h3>
    </div>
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
    eff?.signalized,
  );
  let details: ReactElement | null = null;
  if (selection.kind === 'edge') {
    const info = ctx.edges.get(selection.id);
    const direction = eff?.direction.get(selection.id) ?? info?.baseDirection;
    details = (
      <dl className={DL}>
        <div>
          <dt>{t('editor.inspector.type')}</dt>
          <dd>{t('editor.inspector.typeRoadSegment')}</dd>
        </div>
        <div>
          <dt>{t('editor.inspector.streetName')}</dt>
          <dd>{info?.name ?? t('editor.inspector.noName')}</dd>
        </div>
        <div>
          <dt>{t('editor.inspector.id')}</dt>
          <dd className="font-mono">{selection.id}</dd>
        </div>
        <div>
          <dt>{te('editor.inspector.lanes')}</dt>
          <dd>
            {String(
              geometry === null
                ? (laneCounts.get(selection.id) ?? 0)
                : (geometry.lanesByEdge.get(selection.id)?.length ?? 0),
            )}
          </dd>
        </div>
        <div>
          <dt>{t('editor.inspector.state')}</dt>
          <dd>
            {direction === 'ONE_WAY_FORWARD'
              ? t('editor.direction.oneWayForward')
              : direction === 'ONE_WAY_REVERSE'
                ? t('editor.direction.oneWayReverse')
                : t('editor.direction.twoWay')}
          </dd>
        </div>
      </dl>
    );
  } else if (selection.kind === 'junction') {
    const info = ctx.junctions.get(selection.id);
    const junction = geometry?.junctionById.get(selection.id);
    const connections = geometry?.connectionsByJunction.get(selection.id) ?? [];
    const phases = eff?.phaseDurations.get(selection.id);
    const cycle = (info?.phases ?? []).reduce(
      (sum, p) => sum + (phases?.get(p.phaseId) ?? p.durationSeconds),
      0,
    );
    const now = eff?.signalized.has(selection.id) ?? info?.signalized === true;
    const base = info?.signalized === true;
    const signalState =
      now && !base ? 'added' : !now && base ? 'removed' : now ? 'signalized' : 'none';
    details = (
      <dl className={DL}>
        <div>
          <dt>{t('editor.inspector.type')}</dt>
          <dd>{t('editor.inspector.typeIntersection')}</dd>
        </div>
        <div>
          <dt>{t('editor.inspector.id')}</dt>
          <dd className="font-mono">{selection.id}</dd>
        </div>
        {junction === undefined ? null : (
          <>
            <div>
              <dt>{te('editor.inspector.junctionType')}</dt>
              <dd>{junctionTypeText(junction.type, te)}</dd>
            </div>
            <div>
              <dt>{te('editor.inspector.connections')}</dt>
              <dd>{String(connections.length)}</dd>
            </div>
          </>
        )}
        <div>
          <dt>{t('editor.inspector.state')}</dt>
          <dd>
            {signalState === 'added'
              ? te('editor.signal.stateAdded')
              : signalState === 'removed'
                ? te('editor.signal.stateRemoved')
                : signalState === 'signalized'
                  ? t('editor.inspector.signalized', { seconds: String(cycle) })
                  : t('editor.inspector.unsignalized')}
          </dd>
        </div>
      </dl>
    );
  }
  const laneGroups: Array<{ id: string; lanes: readonly NetworkLane[] }> = [];
  if (selection.kind === 'edge' && geometry !== null) {
    const twin = ctx.edges.get(selection.id)?.twinEdgeId ?? null;
    for (const id of twin === null ? [selection.id] : [selection.id, twin]) {
      laneGroups.push({ id, lanes: geometry.lanesByEdge.get(id) ?? [] });
    }
  }
  const shownConnections =
    selection.kind === 'junction'
      ? (geometry?.connectionsByJunction.get(selection.id) ?? []).slice(0, MAX_CONNECTION_ROWS)
      : [];
  const connectionTotal =
    selection.kind === 'junction'
      ? (geometry?.connectionsByJunction.get(selection.id)?.length ?? 0)
      : 0;
  return (
    <section className={PANEL_SECTION} aria-labelledby="ed-inspector-h">
      {heading}
      <h4 className={PANEL_SUBHEADING}>{te('editor.shell.baseline.heading')}</h4>
      <p className={MUTED_TEXT}>{te('editor.shell.baseline.readOnly')}</p>
      {details}
      {selection.kind === 'edge' && geometry === null ? (
        <p className={MUTED_TEXT}>{te('editor.inspector.noLaneDetail')}</p>
      ) : null}
      <LaneLists groups={laneGroups} />
      {shownConnections.length > 0 ? (
        <details className="min-w-0">
          <summary className="cursor-pointer text-sm font-medium text-on-surface">
            {te('editor.inspector.connectionsView', { count: String(connectionTotal) })}
          </summary>
          <ul className={`${BULLET_LIST} mt-2`} aria-label={te('editor.inspector.connectionList')}>
            {shownConnections.map((connection) => (
              <li key={connection.id} className="break-words">
                {connectionText(connection, te)}
              </li>
            ))}
          </ul>
          {connectionTotal > shownConnections.length ? (
            <p className={MUTED_TEXT}>
              {te('editor.inspector.connectionsMore', { count: String(shownConnections.length) })}
            </p>
          ) : null}
        </details>
      ) : null}
      {controls.note === 'unsignalized' ? (
        <p className={BODY_TEXT}>{t('editor.signal.noSignal')}</p>
      ) : null}
      {controls.note === 'signalAdded' ? (
        <p className={BODY_TEXT}>{te('editor.signal.addedNote')}</p>
      ) : null}
      {controls.note === 'signalRemoved' ? (
        <p className={BODY_TEXT}>{te('editor.signal.removedNote')}</p>
      ) : null}
      {controls.note === 'outsideStudyArea' ? (
        <p className={BODY_TEXT}>{t('editor.inspector.outsideStudyArea')}</p>
      ) : null}
      {controls.direction || controls.signal || controls.signalToggleEnabled ? (
        <h4 className={PANEL_SUBHEADING}>{te('editor.shell.modification.heading')}</h4>
      ) : null}
      {controls.direction && selection.kind === 'edge' ? (
        <>
          <DirectionControls edgeId={selection.id} />
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {(['editor.shell.lanesEdit', 'editor.shell.speedEdit'] as const).map((key) => (
              <li key={key} className="flex items-center justify-between gap-2 text-sm text-muted">
                <span>{te(key)}</span>
                <button type="button" disabled className={buttonClass()}>
                  {te('editor.shell.soon')}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {controls.signalToggle !== null &&
      controls.signalToggleEnabled &&
      selection.kind === 'junction' ? (
        <SignalToggle junctionId={selection.id} kind={controls.signalToggle} />
      ) : null}
      {controls.signal && selection.kind === 'junction' ? (
        <SignalControls junctionId={selection.id} />
      ) : null}
    </section>
  );
}
