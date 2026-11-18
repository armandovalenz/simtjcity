// EditorView: the editor layout. DOM order is the focus order (7.1, 15.11): feature list,
// Inspector, issue list, save controls, then the map. Escape anywhere clears the selection and
// returns focus to the feature list (8.7). Network artifacts gate everything: until all of them
// parsed and agree, no overlay and no editing control exist (1.8, 13.3).
import { ALERT_BOX, BODY_TEXT } from './styles';
import type { KeyboardEvent, ReactElement, ReactNode } from 'react';
import { Link } from 'react-router';
import { ErrorMessage, MapProvider } from '../../shared';
import { AreaModeBanner } from './area-mode/AreaModeBanner';
import { DemandPanel } from './demand/DemandPanel';
import { DesireFilterProvider } from './demand/desire-filter';
import { useEditorT } from './i18n/editor-messages';
import { BoxLayer } from './map/BoxLayer';
import { DesireLineLayer } from './map/DesireLineLayer';
import { ZoneLayer } from './map/ZoneLayer';
import { ZoneVertexLayer } from './map/ZoneVertexLayer';
import { BoxHandle } from './study-area/BoxHandle';
import { StudyAreaSelector } from './study-area/StudyAreaSelector';
import { statusKey } from './study-area/area-status';
import { ZoneDrawingTool } from './zones/ZoneDrawingTool';
import { ZoneList } from './zones/ZoneList';
import { NetworkOverlay } from './map/NetworkOverlay';
import { ConflictDialog } from './panels/ConflictDialog';
import { FEATURE_LIST_ID, FeatureList } from './panels/FeatureList';
import { Inspector } from './panels/Inspector';
import { NetworkViewPanel } from './panels/NetworkViewPanel';
import { IssueList } from './panels/IssueList';
import { DisclosureLabels, ReadOnlyBanner, RunGateNotice } from './panels/Notices';
import { ProposalReviewPanel } from './proposals/ProposalReviewPanel';
import { Toolbar, useEditorShortcuts } from './panels/Toolbar';
import { TransitRouteEditor } from './panels/TransitRouteEditor';
import { useAvailability, useDispatch, useEditorState } from './session/store';
import { UnsavedGuard } from './session/unsaved-guard';

const LAYOUT = 'grid items-start gap-4 lg:grid-cols-[minmax(320px,400px)_minmax(0,1fr)]';
const SIDE_COLUMN = 'flex min-w-0 flex-col gap-4';
const MAP_FRAME =
  'relative h-[70vh] min-h-[480px] overflow-hidden rounded-lg border border-line bg-sunken';

/** Zona Río; the overlay replaces it with the study area bounds or the stored camera. */
const INITIAL_VIEW = { center: [-117.0, 32.53] as [number, number], zoom: 13 };

/** `mapChildren` lets a test mount a probe inside the Map_Provider; production passes nothing. */
export function EditorView(props: { readonly mapChildren?: ReactNode } = {}): ReactElement {
  const t = useEditorT();
  const state = useEditorState();
  const availability = useAvailability();
  const dispatch = useDispatch();
  const shortcut = useEditorShortcuts();
  const load = state.load;

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Escape' && !event.defaultPrevented && state.selection !== null) {
      dispatch({ type: 'selectionCleared' });
      document.getElementById(FEATURE_LIST_ID)?.focus();
      return;
    }
    shortcut(event);
  };

  let body: ReactElement;
  if (state.mode === 'picker' && state.studyArea !== null) {
    body = (
      <div className={LAYOUT}>
        <div className={SIDE_COLUMN}>
          <StudyAreaSelector />
        </div>
        <div className={MAP_FRAME}>
          <MapProvider initialView={INITIAL_VIEW}>
            <BoxLayer />
            <BoxHandle />
            {props.mapChildren}
          </MapProvider>
        </div>
      </div>
    );
  } else if (state.mode === 'picker') {
    body = (
      <>
        <p className={BODY_TEXT}>{t('editor.picker.body')}</p>
        {availability['studyArea.prepare'] ? (
          <p className={BODY_TEXT}>
            <Link className="text-focus underline" to={{ search: 'view=studyArea' }}>
              {t('editor.studyArea.start')}
            </Link>
          </p>
        ) : null}
      </>
    );
  } else if (load.kind === 'idle' || load.kind === 'loading') {
    body = (
      <p role="status" className={BODY_TEXT}>
        {t('editor.load.loading')}
      </p>
    );
  } else if (load.kind === 'error') {
    body = (
      <ErrorMessage
        error={load.error}
        onRetry={() => {
          dispatch({ type: 'loadRetry' });
        }}
      />
    );
  } else if (load.kind === 'invalid') {
    body = (
      <div role="alert" className={ALERT_BOX}>
        <p>{t('editor.load.invalid')}</p>
        <p>{t('errors.reference', { correlationId: load.correlationId })}</p>
      </div>
    );
  } else if (load.kind === 'mismatch') {
    body = (
      <div role="alert" className={ALERT_BOX}>
        <p>{t('editor.load.mismatch')}</p>
        <p>{t('errors.reference', { correlationId: load.correlationId })}</p>
      </div>
    );
  } else if (load.kind === 'areaNotReady') {
    const key = statusKey(load.status);
    body = (
      <p role="status" className={BODY_TEXT}>
        {t('editor.load.areaNotReady', { status: key === null ? load.status : t(key) })}
      </p>
    );
  } else {
    body = (
      <div className={LAYOUT}>
        <div className={SIDE_COLUMN}>
          <ReadOnlyBanner />
          <AreaModeBanner />
          <NetworkViewPanel />
          <FeatureList />
          <Inspector />
          <TransitRouteEditor />
          <IssueList />
          <Toolbar />
          {state.mode === 'version' ? <ProposalReviewPanel /> : null}
          <RunGateNotice />
          <ConflictDialog />
          <DisclosureLabels />
          <ZoneList />
          <ZoneDrawingTool />
          <DemandPanel />
        </div>
        <div className={MAP_FRAME}>
          <MapProvider initialView={INITIAL_VIEW}>
            <NetworkOverlay />
            <ZoneLayer />
            <ZoneVertexLayer />
            <DesireLineLayer />
            {props.mapChildren}
          </MapProvider>
        </div>
      </div>
    );
  }

  return (
    <DesireFilterProvider>
      <section
        aria-labelledby="ed-title"
        onKeyDown={onKeyDown}
        className="flex flex-col gap-4 px-4 py-4"
      >
        <h2 id="ed-title" className="m-0 font-headline text-2xl font-semibold text-on-surface">
          {t('editor.title')}
        </h2>
        {body}
        <UnsavedGuard />
      </section>
    </DesireFilterProvider>
  );
}
