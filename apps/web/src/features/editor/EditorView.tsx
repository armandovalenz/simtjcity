// EditorView: the editor layout. DOM order is the focus order (7.1, 15.11): feature list,
// Inspector, issue list, save controls, then the map. Escape anywhere clears the selection and
// returns focus to the feature list (8.7). Network artifacts gate everything: until all of them
// parsed and agree, no overlay and no editing control exist (1.8, 13.3).
import type { KeyboardEvent, ReactElement, ReactNode } from 'react';
import { ErrorMessage, MapProvider, useT } from '../../shared';
import { BoxLayer } from './map/BoxLayer';
import { NetworkOverlay } from './map/NetworkOverlay';
import { ConflictDialog } from './panels/ConflictDialog';
import { FEATURE_LIST_ID, FeatureList } from './panels/FeatureList';
import { Inspector } from './panels/Inspector';
import { IssueList } from './panels/IssueList';
import { DisclosureLabels, ReadOnlyBanner, RunGateNotice } from './panels/Notices';
import { Toolbar, useEditorShortcuts } from './panels/Toolbar';
import { TransitRouteEditor } from './panels/TransitRouteEditor';
import { useDispatch, useEditorState } from './session/store';
import { UnsavedGuard } from './session/unsaved-guard';
import { DetailsRegion } from './setup/DetailsRegion';
import { ZoneLayer } from './map/ZoneLayer';
import { MapFocusProvider } from './setup/focus/map-focus-context';
import { MapDecor } from './setup/MapDecor';
import { ModalGuardProvider } from './setup/modal-slot';
import { SetupPanel } from './setup/SetupPanel';
import { TrafficSetupSummary } from './setup/TrafficSetupSummary';

/** Zona Río; the overlay replaces it with the study area bounds or the stored camera. */
const INITIAL_VIEW = { center: [-117.0, 32.53] as [number, number], zoom: 13 };

/** `mapChildren` lets a test mount a probe inside the Map_Provider; production passes nothing. */
export function EditorView(props: { readonly mapChildren?: ReactNode } = {}): ReactElement {
  const t = useT();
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
    shortcut(event);
  };

  const areaMode = state.mode === 'area';
  let body: ReactElement;
  if (state.mode === 'picker' && state.route.view === 'studyArea') {
    body = (
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 400px) 1fr', gap: 16 }}>
        <div>
          <SetupPanel mode="area" />
        </div>
        <div style={{ height: '70vh', minHeight: 480, position: 'relative' }}>
          <MapProvider initialView={INITIAL_VIEW}>
            <BoxLayer />
            {props.mapChildren}
          </MapProvider>
          <MapDecor />
        </div>
      </div>
    );
  } else if (state.mode === 'picker') {
    body = <p>{t('editor.picker.body')}</p>;
  } else if (load.kind === 'idle' || load.kind === 'loading') {
    body = <p role="status">{t('editor.load.loading')}</p>;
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
      <div role="alert">
        <p>{t('editor.load.invalid')}</p>
        <p>{t('errors.reference', { correlationId: load.correlationId })}</p>
      </div>
    );
  } else if (load.kind === 'mismatch') {
    body = (
      <div role="alert">
        <p>{t('editor.load.mismatch')}</p>
        <p>{t('errors.reference', { correlationId: load.correlationId })}</p>
      </div>
    );
  } else if (load.kind === 'areaNotReady') {
    body = <p role="status">{t('editor.load.areaNotReady', { status: load.status })}</p>;
  } else {
    body = (
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 400px) 1fr', gap: 16 }}>
        <div>
          {areaMode ? <SetupPanel mode="area" /> : <TrafficSetupSummary />}
          {areaMode ? (
            <DetailsRegion defaultOpen={false}>
              <FeatureList />
              <IssueList />
            </DetailsRegion>
          ) : null}
          <ReadOnlyBanner />
          {areaMode ? null : <FeatureList />}
          <Inspector />
          <TransitRouteEditor />
          {areaMode ? null : <IssueList />}
          <Toolbar />
          <RunGateNotice />
          <ConflictDialog />
          <DisclosureLabels />
        </div>
        <div style={{ height: '70vh', minHeight: 480, position: 'relative' }}>
          <MapProvider initialView={INITIAL_VIEW}>
            <NetworkOverlay />
            {areaMode ? <ZoneLayer /> : null}
            {props.mapChildren}
          </MapProvider>
          {areaMode ? <MapDecor /> : null}
        </div>
      </div>
    );
  }

  return (
    <section aria-labelledby="ed-title" onKeyDown={onKeyDown}>
      <h2 id="ed-title">{t('editor.title')}</h2>
      <ModalGuardProvider>
        <MapFocusProvider>{body}</MapFocusProvider>
        <UnsavedGuard />
      </ModalGuardProvider>
    </section>
  );
}
