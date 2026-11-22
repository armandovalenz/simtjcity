// Box overlay of the Study_Area_Selector (2d-editor 18.3, 18.4, 18.10 to 18.13; scenario-setup-ux
// R13): the Zona Río rectangle outline labeled "Available area (Zona Río)", the map dimmed outside
// it, and the Box_Draft drawn with a translucent fill, a solid outline while valid and a dashed red
// one while not, eight resize handles and the size in km² at its corner. The pointer work is in
// `createBoxController` (crosshair draw, handle resize, move, Escape, right-button pan); the
// keyboard path is BoxHandle and the corner fields.
import { boxExtent } from '@simtj/geospatial';
import { useEffect, useMemo, useRef, type ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { boxAreaKm2 } from '../study-area/box-draft';
import { HANDLES } from '../study-area/box-interaction';
import { createBoxController, type BoxInteractionPort } from '../study-area/box-map-controller';
import { useBoxSession } from '../study-area/box-session';
import { handlePosition } from '../study-area/hit-test';
import { useAvailability, useEditorState } from '../session/store';
import { AUX_SRC } from './layer-ids';
import { boxLayers } from './layers';
import { boxSourceData } from './sources';
import { useLayerGroup, useMapPort } from './use-layer-group';

const SOURCES = [AUX_SRC.box] as const;

export function BoxLayer(): ReactElement | null {
  const t = useEditorT();
  const port = useMapPort();
  const session = useBoxSession();
  const availability = useAvailability();
  const selector = useEditorState().studyArea;
  const fixture = selector?.fixture.kind === 'ready' ? selector.fixture : null;
  const fixtureLabel = t('editor.studyArea.fixtureLabel');
  const plans = useMemo(() => boxLayers({ fixture: fixtureLabel }), [fixtureLabel]);
  const group = useLayerGroup(port, fixture !== null, SOURCES, plans);
  const extent = useMemo(() => (fixture === null ? null : boxExtent(fixture.boundary)), [fixture]);
  const draft = selector?.draft ?? null;
  const valid = selector?.validation?.valid ?? false;
  const canPrepare = availability['studyArea.prepare'];
  const canEdit = session?.canEdit ?? false;
  const drawing = session?.state.drag?.kind === 'draw' && session.state.box === null;
  const shown = drawing ? null : draft;
  const sizeText = useMemo(
    () =>
      shown === null || fixture === null
        ? undefined
        : t('editor.studyArea.size', {
            areaKm2: boxAreaKm2(shown).toFixed(2),
            maxKm2: String(fixture.maxKm2),
          }),
    [shown, fixture, t],
  );
  const showHandles = canEdit && canPrepare && session?.tool === 'draw';
  const fitted = useRef(false);

  useEffect(() => {
    const g = group.current;
    if (g === null || extent === null) return;
    const handles =
      shown === null || !showHandles
        ? []
        : HANDLES.map((h) => [h, handlePosition(shown, h)] as const);
    g.setData({ [AUX_SRC.box]: boxSourceData(shown, extent, valid, { sizeText, handles }) });
  }, [group, extent, shown, valid, sizeText, showHandles, port]);

  // Fit the camera to the Fixture_Boundary once (18.3).
  useEffect(() => {
    if (port === null || extent === null || fitted.current) return;
    fitted.current = true;
    port.fitBounds(
      [
        [extent.west, extent.south],
        [extent.east, extent.north],
      ],
      { padding: 32 },
    );
  }, [port, extent]);

  // Pointer interaction. The controller reads the session through getters, so it is created once
  // per map and box rectangle; `refresh` re-reads the tool and the permission.
  const live = useRef(session);
  live.current = session;
  const controller = useRef<ReturnType<typeof createBoxController> | null>(null);
  const bounds = session?.bounds ?? null;
  const interactive = port !== null && bounds !== null && canPrepare;
  useEffect(() => {
    if (!interactive) return undefined;
    const made = createBoxController(port as unknown as BoxInteractionPort, {
      state: () => live.current?.getState() ?? { box: null, drag: null, note: null, undo: [] },
      bounds: () => live.current?.bounds ?? null,
      tool: () => live.current?.tool ?? 'draw',
      canPrepare: () => live.current?.canEdit ?? false,
      dispatch: (event) => {
        live.current?.send(event);
      },
      frame: (fn) => {
        const id = requestAnimationFrame(fn);
        return () => {
          cancelAnimationFrame(id);
        };
      },
      window,
    });
    controller.current = made;
    return () => {
      made.dispose();
      controller.current = null;
    };
  }, [interactive, port]);
  useEffect(() => {
    controller.current?.refresh();
  }, [session?.tool, canEdit, session?.state.drag]);
  return null;
}
