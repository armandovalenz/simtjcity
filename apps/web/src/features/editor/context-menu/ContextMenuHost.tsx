// ContextMenuHost (Requirement 32): mounted inside the Map_Provider next to the NetworkOverlay. It
// listens for a right-click on the map, selects what is under the pointer and opens the menu there,
// registers where an item is on screen for the keyboard path, and renders the menu. A right-press
// that moves 4 px or more is a drag and never opens the menu, so right-drag rotate and pitch work.
import { useCallback, useEffect, useMemo, useRef, type ReactElement } from 'react';
import { announce } from '../../../shared';
import { useEditorCompose } from '../helper/shell-adapter';
import { useEditorT } from '../i18n/editor-messages';
import { hitToleranceMeters } from '../map/interactions';
import type { MapClickEvent, MapPointerEvent } from '../map/map-port';
import { joinedSignalJunctionIds } from '../map/signal-sharing';
import { boundsOfFeatures } from '../map/sources';
import { useGeometryIndex } from '../map/use-geometry-index';
import { useMapPort } from '../map/use-layer-group';
import { useTool } from '../panels/tool-context';
import { useRouteActions } from '../panels/use-route-actions';
import { useEffectiveNetwork } from '../panels/use-effective';
import { revealAdvanced } from '../panels/advanced-id';
import { requestReopen, setBackTarget } from '../shared-ui/dialog-bridge';
import { useSetupFocus } from '../setup/focus/setup-focus';
import { useAvailability, useDispatch, useEditorState, useEditorStore } from '../session/store';
import { runAction, selectAndReveal, selectForMenu, type ActionDeps } from './actions';
import { ContextMenu } from './ContextMenu';
import { hitTestTarget, isClick, overlayTargetAt } from './hit-test';
import { deriveMenuItems, type ActionId, type MenuTarget } from './menu-model';
import { useContextMenu, type Point } from './menu-store';
import { buildMenuInput, positionOf, routeOf, selectionKey, targetLabel } from './menu-target';
import { itemPhrase, promptsFor } from './prompts';
import { useSelectRoute } from './select-route';
/** Moves focus to `id` once it is rendered; gives up after a few frames. */
function focusSoon(id: string): void {
  let frames = 0;
  const attempt = (): void => {
    const root = document.getElementById(id);
    if (root !== null) {
      const first = root.querySelector<HTMLElement>('input, select, textarea, button');
      (first ?? root).focus();
      return;
    }
    frames += 1;
    if (frames < 10) requestAnimationFrame(attempt);
  };
  requestAnimationFrame(attempt);
}
export function ContextMenuHost(): ReactElement | null {
  const te = useEditorT();
  const port = useMapPort();
  const menu = useContextMenu();
  const store = useEditorStore();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const effective = useEffectiveNetwork();
  const geometry = useGeometryIndex();
  const routeActions = useRouteActions();
  const { tool, setTool } = useTool();
  const setup = useSetupFocus();
  const compose = useEditorCompose();
  const selectRoute = useSelectRoute();
  const joined = useMemo(
    () => (geometry === null ? null : joinedSignalJunctionIds(geometry)),
    [geometry],
  );
  const open = menu.open;
  const { close, openMenu, registerAnchors } = menu;
  const area = state.area;
  const blocked = state.mode === 'picker' || state.zones.drawing;
  const labelOf = useCallback(
    (target: MenuTarget): string => targetLabel(store.getState(), target, te),
    [store, te],
  );
  const deps = useMemo<ActionDeps>(
    () => ({
      getState: store.getState,
      dispatch,
      tool,
      setTool,
      route: routeActions.active,
      saveRoute: routeActions.save,
      compose,
      zoomTo: (target) => {
        const current = store.getState().area;
        if (port === null || current === null) return;
        if (target.kind === 'route') {
          // A route line is drawn through its stops: fit them.
          const stops = routeOf(store.getState(), target.id)?.stopIds ?? [];
          const routeBounds = boundsOfFeatures(current.roads, stops);
          if (routeBounds !== null) port.fitBounds(routeBounds, { padding: 64, maxZoom: 18 });
          return;
        }
        const twin =
          target.kind === 'edge'
            ? (current.context.edges.get(target.id)?.twinEdgeId ?? null)
            : null;
        const bounds = boundsOfFeatures(
          current.roads,
          twin === null ? [target.id] : [target.id, twin],
        );
        if (bounds !== null) port.fitBounds(bounds, { padding: 64, maxZoom: 18 });
      },
      reveal: setup.reveal,
      clearPendingFocus: setup.clearPendingFocus,
      revealAdvanced,
      openDesireDialog: (lineId) => {
        setBackTarget({
          dialog: 'desire',
          label: te('editor.desireLines.dialogTitle'),
          rowKey: lineId,
        });
        requestReopen();
      },
      focusSoon,
      labelOf,
      selectRoute,
      announceKey: (key, target) => {
        const item = itemPhrase(te, target.kind, labelOf(target));
        announce(
          te(key === 'zoomed' ? 'editor.menu.announce.zoomed' : 'editor.menu.announce.spin', {
            item,
          }),
        );
      },
    }),
    [store, dispatch, tool, setTool, routeActions, compose, port, setup, te, labelOf, selectRoute],
  );
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const toolRef = useRef(tool);
  toolRef.current = tool;
  // Right-click on the map. `mousedown` remembers where the press began; `mouseup` decides.
  useEffect(() => {
    if (port === null || area === null || blocked) return undefined;
    let down: Point | null = null;
    const hit = (event: MapPointerEvent): MenuTarget | null => {
      const current = store.getState().area;
      if (current === null) return null;
      const roadTool =
        toolRef.current === 'roads' ||
        toolRef.current === 'directions' ||
        toolRef.current === 'signals';
      return hitTestTarget({
        featureIndex: current.featureIndex,
        networkRevisionId: current.context.networkRevisionId,
        lngLat: event.lngLat,
        point: event.point,
        toleranceMeters: hitToleranceMeters(port.getZoom(), port.getCenter().lat),
        port,
        prefer: roadTool ? 'network' : 'overlays',
      });
    };
    const onDown = (event: MapPointerEvent): void => {
      down = event.originalEvent?.button === 2 ? { x: event.point.x, y: event.point.y } : null;
    };
    const onUp = (event: MapPointerEvent): void => {
      if (event.originalEvent?.button !== 2) return;
      const start = down;
      down = null;
      if (start === null || !isClick(start, event.point)) return;
      const found = hit(event);
      if (found === null) {
        close({ restoreFocus: false });
        return;
      }
      const target = selectForMenu(depsRef.current, found);
      const rect = port.getCanvasContainer().getBoundingClientRect();
      openMenu({
        target,
        at: {
          x: event.originalEvent.clientX ?? rect.left + event.point.x,
          y: event.originalEvent.clientY ?? rect.top + event.point.y,
        },
        source: 'pointer',
      });
    };
    // The browser's own menu would cover ours: stop it over an item, leave it over empty map.
    const onContext = (event: MapPointerEvent): void => {
      if (hit(event) === null) {
        close({ restoreFocus: false });
        return;
      }
      event.originalEvent?.preventDefault?.();
    };
    // A left click with the Pointer tool on a stop, bus route, trip line or zone selects it and
    // shows its data (#308). NetworkOverlay leaves exactly these clicks alone (same hit-test), and
    // keeps handling road segments, intersections, misses and every other tool.
    const onClick = (event: MapClickEvent): void => {
      if (toolRef.current !== 'pointer' || event.point === undefined) return;
      const current = store.getState().area;
      if (current === null) return;
      const found = overlayTargetAt({
        featureIndex: current.featureIndex,
        networkRevisionId: current.context.networkRevisionId,
        lngLat: event.lngLat,
        point: event.point,
        toleranceMeters: hitToleranceMeters(port.getZoom(), port.getCenter().lat),
        port,
      });
      if (found !== null) selectAndReveal(depsRef.current, found);
    };
    port.on('click', onClick);
    port.on('mousedown', onDown);
    port.on('mouseup', onUp);
    port.on('contextmenu', onContext);
    return () => {
      port.off('click', onClick);
      port.off('mousedown', onDown);
      port.off('mouseup', onUp);
      port.off('contextmenu', onContext);
    };
  }, [port, area, blocked, store, close, openMenu]);
  // Where an item is on screen, for a menu opened from the keyboard.
  useEffect(() => {
    if (port === null) return undefined;
    registerAnchors((target) => {
      const at = positionOf(store.getState(), target);
      if (at === null || port.project === undefined) return null;
      const p = port.project([at[0], at[1]]);
      const rect = port.getCanvasContainer().getBoundingClientRect();
      if (p.x < 0 || p.y < 0 || p.x > rect.width || p.y > rect.height) return null;
      return { x: rect.left + p.x, y: rect.top + p.y };
    });
    return () => {
      registerAnchors(null);
    };
  }, [port, store, registerAnchors]);
  // The menu closes when the map moves or zooms, the tool or the selection changes, or the editor
  // leaves the state it was opened in.
  useEffect(() => {
    if (port === null || open === null) return undefined;
    const onMove = (): void => {
      close({ restoreFocus: false });
    };
    port.on('move', onMove);
    return () => {
      port.off('move', onMove);
    };
  }, [port, open, close]);
  useEffect(() => {
    if (open !== null) close({ restoreFocus: false });
    // Only a change of tool closes: `open` is read at that moment.
  }, [tool]);
  const key = selectionKey(state);
  useEffect(() => {
    if (open !== null && (open.selectionKey !== key || blocked || state.load.kind !== 'ready')) {
      close({ restoreFocus: false });
    }
  }, [open, key, blocked, state.load.kind, close]);
  const input = useMemo(
    () =>
      open === null
        ? null
        : buildMenuInput(open.target, {
            state,
            availability,
            effective,
            joined,
            route:
              routeActions.active === null
                ? null
                : { stopIds: routeActions.active.stopIds, isDraft: routeActions.isDraft },
            spin: compose !== null,
          }),
    [
      open,
      state,
      availability,
      effective,
      joined,
      routeActions.active,
      routeActions.isDraft,
      compose,
    ],
  );
  if (open === null || input === null) return null;
  const model = deriveMenuItems(input);
  const label = targetLabel(state, open.target, te);
  const signalized = input.junction?.signalized ?? false;
  const prompts = promptsFor(te, open.target.kind, label, signalized).map((p) => ({
    key: p.key,
    text: p.text,
  }));
  const onRun = (id: ActionId, prompt?: string): void => {
    const result = runAction(id, input, deps, prompt === undefined ? {} : { prompt });
    close({ restoreFocus: !result.movedFocus });
  };
  return (
    <ContextMenu
      model={model}
      at={open.at}
      prompts={prompts}
      onRun={onRun}
      onClose={() => {
        close();
      }}
    />
  );
}
