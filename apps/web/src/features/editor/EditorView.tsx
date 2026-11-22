// EditorView: the editor layout. DOM order is the focus order (7.1, 15.11): feature list,
// Inspector, issue list, save controls, then the map. Escape anywhere clears the selection and
// returns focus to the feature list (8.7). Network artifacts gate everything: until all of them
// parsed and agree, no overlay and no editing control exist (1.8, 13.3).
import { ALERT_BOX, BODY_TEXT } from './styles';
import type { KeyboardEvent, ReactElement, ReactNode } from 'react';
import { ErrorMessage, MapProvider } from '../../shared';
import { PickerHome } from './home/PickerHome';
import { ModeIndicator } from './panels/ModeIndicator';
import { DesireFilterProvider } from './demand/desire-filter';
import { useEditorT } from './i18n/editor-messages';
import { BoxLayer } from './map/BoxLayer';
import { DesireLineLayer } from './map/DesireLineLayer';
import { ZoneLayer } from './map/ZoneLayer';
import { ToolHint } from './map/ToolHint';
import { ZoneVertexLayer } from './map/ZoneVertexLayer';
import { BoxHandle } from './study-area/BoxHandle';
import { BoxSessionProvider } from './study-area/box-session';
import { StudyAreaSelector } from './study-area/StudyAreaSelector';
import { statusKey } from './study-area/area-status';
import { AdvancedSection } from './panels/AdvancedSection';
import { MapChrome } from './map/MapChrome';
import { NetworkOverlay } from './map/NetworkOverlay';
import { StatusBar } from './panels/StatusBar';
import { ConflictDialog } from './panels/ConflictDialog';
import { FEATURE_LIST_ID, FeatureList } from './panels/FeatureList';
import { Inspector } from './panels/Inspector';
import { NetworkViewPanel } from './panels/NetworkViewPanel';
import { IssueList } from './panels/IssueList';
import { DisclosureLabels, ReadOnlyBanner, RunGateNotice } from './panels/Notices';
import { ProposalReviewPanel } from './proposals/ProposalReviewPanel';
import { ResultsPlaceholder } from './panels/ResultsPlaceholder';
import { SimulateControl } from './run/SimulateControl';
import { Toolbar, useEditorShortcuts } from './panels/Toolbar';
import { ToolRail } from './panels/ToolRail';
import { ToolProvider, toolForKey, useTool } from './panels/tool-context';
import { TransitRouteEditor } from './panels/TransitRouteEditor';
import { useDispatch, useEditorState } from './session/store';
import { UnsavedGuard } from './session/unsaved-guard';
import { SetupFocusProvider } from './setup/focus/setup-focus';
import { MapFocusMenu } from './setup/MapFocusMenu';
import { SetupPanel } from './setup/SetupPanel';
import { TrafficSetupSummary } from './setup/TrafficSetupSummary';

const LAYOUT = 'grid items-start gap-4 lg:grid-cols-[minmax(320px,400px)_minmax(0,1fr)]';
const EDIT_LAYOUT = 'grid items-start gap-3 lg:grid-cols-[auto_minmax(0,1fr)_minmax(320px,400px)]';
const SIDE_SCROLL = 'lg:col-start-3 lg:row-start-1 lg:max-h-[78vh] lg:overflow-y-auto';
const MAP_CENTER = 'lg:col-start-2 lg:row-start-1';
// `[&>*]:shrink-0`: in this height-limited column a card with an explicit `min-h-*` loses its
// automatic content minimum and shrinks below its content, painting over the card below it.
const SIDE_COLUMN = 'flex min-w-0 flex-col gap-4 [&>*]:shrink-0';
const MAP_FRAME =
  'relative h-[70vh] min-h-[480px] overflow-hidden rounded-lg border border-line bg-sunken';

/** Zona Río; the overlay replaces it with the study area bounds or the stored camera. */
const INITIAL_VIEW = { center: [-117.0, 32.53] as [number, number], zoom: 13 };

function isTextTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      'input, textarea, select, button, [contenteditable=""], [contenteditable="true"]',
    ) !== null
  );
}
/** `mapChildren` lets a test mount a probe inside the Map_Provider; production passes nothing. */
export function EditorView(props: { readonly mapChildren?: ReactNode } = {}): ReactElement {
  return (
    <ToolProvider>
      <EditorViewBody {...props} />
    </ToolProvider>
  );
}
function EditorViewBody(props: { readonly mapChildren?: ReactNode }): ReactElement {
  const { tool, setTool } = useTool();
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const shortcut = useEditorShortcuts();
  const load = state.load;

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Escape' && !event.defaultPrevented && state.selection !== null) {
      dispatch({ type: 'selectionCleared' });
      document.getElementById(FEATURE_LIST_ID)?.focus();
      return;
    }
    if (state.zones.drawing && !isTextTarget(event.target)) {
      if (event.key === 'Enter') {
        event.preventDefault();
        dispatch({ type: 'zoneDrawFinished' });
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        dispatch({ type: 'zonePendingVertexRemoved' });
        return;
      }
    }
    const picked = toolForKey(event);
    if (picked !== null && state.load.kind === 'ready' && state.mode !== 'picker') {
      setTool(picked);
      return;
    }
    shortcut(event);
  };

  let body: ReactElement;
  if (state.mode === 'picker' && state.studyArea !== null) {
    body = (
      <BoxSessionProvider>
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
      </BoxSessionProvider>
    );
  } else if (state.mode === 'picker') {
    body = <PickerHome />;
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
    const showLayers = tool === 'pointer' || tool === 'layers';
    const showTransit = tool === 'pointer' || tool === 'routes' || tool === 'stops';
    body = (
      <div className="flex flex-col gap-3">
        <header
          className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line bg-raised px-3 py-2"
          data-testid="editor-top-bar"
        >
          <ModeIndicator />
          <Toolbar />
          <SimulateControl />
        </header>
        <div className={EDIT_LAYOUT}>
          <ToolRail />
          <div className={`${SIDE_COLUMN} ${SIDE_SCROLL}`} data-testid="editor-side-column">
            <ReadOnlyBanner />
            <SetupPanel />
            {showLayers ? <NetworkViewPanel /> : null}
            {showLayers ? <MapFocusMenu /> : null}
            <FeatureList />
            <Inspector />
            {showTransit ? <TransitRouteEditor /> : null}
            <IssueList />
            {state.mode === 'version' ? <ProposalReviewPanel /> : null}
            <RunGateNotice />
            <ConflictDialog />
            <DisclosureLabels />
            <ResultsPlaceholder />
            <TrafficSetupSummary />
            <AdvancedSection />
          </div>
          <div className={`${MAP_FRAME} ${MAP_CENTER}`}>
            <MapProvider initialView={INITIAL_VIEW}>
              <NetworkOverlay />
              <MapChrome />
              <ZoneLayer />
              <ZoneVertexLayer />
              <DesireLineLayer />
              {props.mapChildren}
            </MapProvider>
            <ToolHint />
          </div>
        </div>
        <StatusBar />
      </div>
    );
  }
  return (
    <DesireFilterProvider>
      <SetupFocusProvider>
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
      </SetupFocusProvider>
    </DesireFilterProvider>
  );
}
