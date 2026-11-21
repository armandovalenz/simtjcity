// BoxLayer: draws the study area box and the Zona Río rectangle on the shell's map and connects the
// pointer controller to the editor store (scenario-setup-ux R13.1 to R13.6, R13.14). Renders
// nothing. The reducer owns the box; this component only draws it and relays pointer events.
import { useEffect, useRef, type ReactElement } from 'react';
import { useMap, useT } from '../../../shared';
import { useAvailability, useDispatch, useEditorState, useGetState } from '../session/store';
import { boxAreaKm2 } from '../study-area/box-draft';
import { BOX_LAYER, BOX_SRC, boxLayers, boxSourceData } from '../study-area/box-layers';
import {
  createBoxController,
  type BoxController,
  type BoxInteractionPort,
} from '../study-area/box-map-controller';
import { EMPTY_BOX_STATE } from '../study-area/box-interaction';
import { selectorValidity } from '../study-area/study-area-state';
import { firstSymbolLayerId } from './layers';
import type { MapPort } from './map-port';
type Port = MapPort & BoxInteractionPort & { fitBounds: MapPort['fitBounds'] };
export function BoxLayer(): ReactElement | null {
  const { map, status } = useMap();
  const t = useT();
  const state = useEditorState();
  const availability = useAvailability();
  const dispatch = useDispatch();
  const getState = useGetState();
  const selector = state.studyArea;
  const bounds = selector?.bounds.kind === 'ready' ? selector.bounds.bounds : null;
  const canPrepare = availability['studyArea.prepare'];
  const port = map === null || status !== 'ready' ? null : (map as unknown as Port);
  // The controller reads the latest values through this ref, so it is created once per map.
  const live = useRef({ canPrepare, dispatch, bounds, getState });
  live.current = { canPrepare, dispatch, bounds, getState };
  const controller = useRef<BoxController | null>(null);
  const draw = useRef<((data: ReturnType<typeof boxSourceData>) => void) | null>(null);
  const fixtureLabel = t('editor.setup.area.fixtureOutline');
  const sizeText = (() => {
    const box = selector?.box.box ?? null;
    if (box === null || bounds === null) return '';
    return t('editor.setup.area.sizeOfMax', {
      size: boxAreaKm2(box).toFixed(2),
      max: String(bounds.maxKm2),
    });
  })();
  // Install the sources and layers while the Zona Río rectangle is known.
  useEffect(() => {
    if (port === null || bounds === null) return undefined;
    const data = new Map<string, unknown>();
    const install = (): void => {
      for (const id of Object.values(BOX_SRC)) {
        if (port.getSource(id) === undefined) {
          port.addSource(id, {
            type: 'geojson',
            data: data.get(id) ?? { type: 'FeatureCollection', features: [] },
          });
        }
      }
      const beforeId = firstSymbolLayerId(port.getStyle());
      for (const plan of boxLayers()) {
        if (port.getLayer(plan.spec.id) !== undefined) continue;
        port.addLayer(plan.spec, plan.placement === 'belowLabels' ? beforeId : undefined);
      }
    };
    const onStyleLoad = (): void => {
      install();
    };
    port.on('style.load', onStyleLoad);
    install();
    draw.current = (next) => {
      for (const [id, collection] of Object.entries(next)) {
        data.set(id, collection);
        port.getSource(id)?.setData(collection);
      }
    };
    // The first view of the selector shows the whole Zona Río rectangle (2d-editor 18.3).
    const f = bounds.fixture;
    port.fitBounds(
      [
        [f.west, f.south],
        [f.east, f.north],
      ],
      { padding: 48 },
    );
    return () => {
      draw.current = null;
      port.off('style.load', onStyleLoad);
      for (const id of Object.values(BOX_LAYER)) {
        if (port.getLayer(id) !== undefined) port.removeLayer(id);
      }
      for (const id of Object.values(BOX_SRC)) {
        if (port.getSource(id) !== undefined) port.removeSource(id);
      }
    };
  }, [port, bounds]);
  // Draw the current box.
  const box = selector?.box.box ?? null;
  const valid = selector === null ? false : (selectorValidity(selector)?.valid ?? false);
  useEffect(() => {
    draw.current?.(
      boxSourceData({ box, bounds, valid, sizeText, fixtureLabel, showHandles: canPrepare }),
    );
  }, [port, bounds, box, valid, sizeText, fixtureLabel, canPrepare]);
  // Pointer control.
  useEffect(() => {
    if (port === null || bounds === null) return undefined;
    const c = createBoxController(port, {
      // Read the store, not the last render: a gesture dispatches several events per frame.
      state: () => live.current.getState().studyArea?.box ?? EMPTY_BOX_STATE,
      bounds: () => live.current.bounds,
      tool: () => live.current.getState().studyArea?.tool ?? 'draw',
      canPrepare: () => live.current.canPrepare,
      dispatch: (event) => {
        live.current.dispatch({ type: 'studyAreaBox', event });
      },
      frame: (fn) => {
        const id = requestAnimationFrame(fn);
        return () => {
          cancelAnimationFrame(id);
        };
      },
      window,
    });
    controller.current = c;
    return () => {
      c.dispose();
      controller.current = null;
    };
  }, [port, bounds]);
  const tool = selector?.tool ?? 'draw';
  const dragKind = selector?.box.drag?.kind ?? null;
  useEffect(() => {
    controller.current?.refresh();
  }, [tool, canPrepare, dragKind, box]);
  return null;
}
