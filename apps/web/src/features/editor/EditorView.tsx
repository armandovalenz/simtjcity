// EditorView: the editor layout. DOM order is the focus order (7.1, 15.11): feature list,
// Inspector, issue list, save controls, then the map. Escape anywhere clears the selection and
// returns focus to the feature list (8.7). Network artifacts gate everything: until all of them
// parsed and agree, no overlay and no editing control exist (1.8, 13.3).
import { ALERT_BOX, BODY_TEXT } from './styles';
import { useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { ErrorMessage, MapProvider } from '../../shared';
import { PickerHome } from './home/PickerHome';
import { ContextMenuHost } from './context-menu/ContextMenuHost';
import { ContextMenuProvider, isMenuKey, useContextMenu } from './context-menu/menu-store';
import { ModeIndicator } from './panels/ModeIndicator';
import { DesireFilterProvider } from './demand/desire-filter';
import { useEditorT } from './i18n/editor-messages';
import { BoxLayer } from './map/BoxLayer';
import { DesireLineLayer } from './map/DesireLineLayer';
import { ZoneLayer } from './map/ZoneLayer';
import { ToolHint } from './map/ToolHint';
import { BackChip } from './shared-ui/BackChip';
import { ZoneVertexLayer } from './map/ZoneVertexLayer';
import { BoxHandle } from './study-area/BoxHandle';
import { BoxSessionProvider } from './study-area/box-session';
import { WorkingChip } from './study-area/WorkingChip';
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
import { SHOW_PLANNING_PROPOSAL_PANEL } from './proposals/panel-visibility';
import { ResultsPlaceholder } from './panels/ResultsPlaceholder';
import { LatestRunChip } from './run/LatestRunChip';
import { SimulateControl } from './run/SimulateControl';
import { Toolbar, useEditorShortcuts } from './panels/Toolbar';
import { ToolRail } from './panels/ToolRail';
import { EditorHelperDelegationPort } from './helper/delegation-port';
import { EditorHelperProposalPort } from './helper/proposal-port';
import { EditorHelperBridge, EditorHelperFocus } from './helper/shell-adapter';
import { RouteHighlightProvider } from './helper/route-highlight-store';
import { RouteHighlightNotice } from './helper/RouteHighlightNotice';
import { ToolProvider, toolForKey, useTool } from './panels/tool-context';
import { TransitRouteEditor } from './panels/TransitRouteEditor';
import { useDispatch, useEditorState } from './session/store';
import { UnsavedGuard } from './session/unsaved-guard';
import { SetupFocusProvider } from './setup/focus/setup-focus';
import { MapFocusMenu } from './setup/MapFocusMenu';
import { SetupPanel } from './setup/SetupPanel';
import { TrafficSetupSummary } from './setup/TrafficSetupSummary';

// Container queries (`@5xl`, 64rem) measure the editor's own width, so the side column drops under
// the map when the Spín dock narrows `<main>` even though the viewport is still `lg`.
const EDIT_LAYOUT =
  'grid items-start gap-3 grid-cols-[auto_minmax(0,1fr)] @5xl:grid-cols-[auto_minmax(0,1fr)_minmax(320px,400px)]';
const SIDE_SCROLL =
  'col-span-2 row-start-2 @5xl:col-span-1 @5xl:col-start-3 @5xl:row-start-1 @5xl:max-h-[78vh] @5xl:overflow-y-auto';
const MAP_CENTER = 'col-start-2 row-start-1';
// `[&>*]:shrink-0`: in this height-limited column a card with an explicit `min-h-*` loses its
// automatic content minimum and shrinks below its content, painting over the card below it.
const SIDE_COLUMN = 'flex min-w-0 flex-col gap-4 [&>*]:shrink-0';
// Picker (study area selector): the shell gives `<main>` the height left under its header and above
// the Label_Bar, so from `lg` the section fills it (`h-full`), the side column scrolls inside itself
// and the map takes the rest. Nothing sits under the Label_Bar, and the page itself never scrolls.
const PICKER_LAYOUT =
  'grid min-h-0 gap-3 lg:flex-1 lg:grid-cols-[minmax(320px,400px)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]';
const PICKER_SIDE = 'flex min-h-0 min-w-0 flex-col lg:h-full';
const PICKER_MAP =
  'relative h-[60vh] min-h-[280px] overflow-hidden rounded-lg border border-line bg-sunken lg:h-full lg:min-h-[240px]';
const MAP_FRAME =
  'relative h-[70vh] min-h-[480px] overflow-hidden rounded-lg border border-line bg-sunken';

/** Zona Río; the overlay replaces it with the study area bounds or the stored camera. */
const INITIAL_VIEW = { center: [-117.0, 32.53] as [number, number], zoom: 13 };

/** Text entry keeps Shift+F10 and the menu key for the browser (a field's own menu). */
function isTextEntry(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !==
      null
  );
}
function isTextTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      'input, textarea, select, button, [contenteditable=""], [contenteditable="true"]',
    ) !== null
  );
}
interface EditorViewProps {
  /** Lets a test mount a probe inside the Map_Provider; production passes nothing. */
  readonly mapChildren?: ReactNode;
  /** Tests of the Proposal_Review_Panel mount it; production uses `SHOW_PLANNING_PROPOSAL_PANEL`. */
  readonly showPlanningProposalPanel?: boolean;
}
export function EditorView(props: EditorViewProps = {}): ReactElement {
  return (
    <ToolProvider>
      <RouteHighlightProvider>
        <ContextMenuProvider>
          <EditorHelperBridge />
          <EditorHelperProposalPort />
          <EditorHelperDelegationPort />
          <EditorViewBody {...props} />
        </ContextMenuProvider>
      </RouteHighlightProvider>
    </ToolProvider>
  );
}
function EditorViewBody(props: EditorViewProps): ReactElement {
  const { tool, setTool } = useTool();
  const t = useEditorT();
  const state = useEditorState();
  const [startedRunId, setStartedRunId] = useState<string | null>(null);
  const dispatch = useDispatch();
  const shortcut = useEditorShortcuts();
  const contextMenu = useContextMenu();
  const load = state.load;

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    // The menu key or Shift+F10 opens the actions of the selected item (Requirement 32.8).
    if (isMenuKey(event) && !isTextEntry(event.target) && contextMenu.openFromKeyboard()) {
      event.preventDefault();
      return;
    }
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
        <div className={PICKER_LAYOUT}>
          <div className={PICKER_SIDE} data-testid="study-area-side">
            <StudyAreaSelector />
          </div>
          <div className={PICKER_MAP} data-testid="study-area-map">
            <MapProvider initialView={INITIAL_VIEW}>
              <BoxLayer />
              <BoxHandle />
              {props.mapChildren}
            </MapProvider>
            <WorkingChip />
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
      <div className="@container flex flex-col gap-3">
        <header
          className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line bg-raised px-3 py-2"
          data-testid="editor-top-bar"
        >
          <ModeIndicator />
          <Toolbar />
          <SimulateControl onStarted={setStartedRunId} />
          {state.mode === 'version' && state.version !== null ? (
            <LatestRunChip
              projectId={state.projectId}
              scenarioId={state.version.scenario.scenarioId}
              startedRunId={startedRunId}
            />
          ) : null}
        </header>
        <div className={EDIT_LAYOUT}>
          <ToolRail />
          <div className={`${SIDE_COLUMN} ${SIDE_SCROLL}`} data-testid="editor-side-column">
            <ReadOnlyBanner />
            <RouteHighlightNotice />
            <SetupPanel />
            {showLayers ? <NetworkViewPanel /> : null}
            {showLayers ? <MapFocusMenu /> : null}
            <FeatureList />
            <Inspector />
            {showTransit ? <TransitRouteEditor /> : null}
            <IssueList />
            {state.mode === 'version' &&
            (props.showPlanningProposalPanel ?? SHOW_PLANNING_PROPOSAL_PANEL) ? (
              <ProposalReviewPanel />
            ) : null}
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
              <ContextMenuHost />
              <EditorHelperFocus />
              <MapChrome />
              <ZoneLayer />
              <ZoneVertexLayer />
              <DesireLineLayer />
              {props.mapChildren}
            </MapProvider>
            <ToolHint />
            <BackChip />
          </div>
        </div>
        <StatusBar />
      </div>
    );
  }
  const pickerFill = state.mode === 'picker' && state.studyArea !== null;
  return (
    <DesireFilterProvider>
      <SetupFocusProvider>
        <section
          aria-labelledby="ed-title"
          onKeyDown={onKeyDown}
          className={
            pickerFill
              ? 'flex flex-col gap-2 px-4 py-2 lg:h-full lg:min-h-[240px]'
              : 'flex flex-col gap-4 px-4 py-4'
          }
        >
          <h2
            id="ed-title"
            className={`m-0 font-headline font-semibold text-on-surface ${pickerFill ? 'text-lg' : 'text-2xl'}`}
          >
            {t('editor.title')}
          </h2>
          {body}
          <UnsavedGuard />
        </section>
      </SetupFocusProvider>
    </DesireFilterProvider>
  );
}
