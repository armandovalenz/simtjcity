// Box overlay of the Study_Area_Selector (Requirements 18.3, 18.4, 18.10 to 18.13): the Fixture_Boundary
// outline labeled "Zona Río curated area", the map dimmed outside it, and the Box_Draft drawn solid
// while valid and dashed red while not. Pointer down and up set the two corners; dragPan is off while
// the selector is open, so the drag draws a box instead of panning. The keyboard path is BoxHandle
// and the corner inputs.
import { boxExtent } from '@simtj/geospatial';
import { useEffect, useMemo, useRef, type ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { boxFromCorners } from '../study-area/box-draft';
import { useDispatch, useEditorState } from '../session/store';
import { AUX_SRC } from './layer-ids';
import { boxLayers } from './layers';
import { boxSourceData } from './sources';
import { useLayerGroup, useMapPort } from './use-layer-group';

const SOURCES = [AUX_SRC.box] as const;

interface PointerEvent {
  readonly lngLat: { readonly lng: number; readonly lat: number };
}

export function BoxLayer(): ReactElement | null {
  const t = useEditorT();
  const port = useMapPort();
  const dispatch = useDispatch();
  const selector = useEditorState().studyArea;
  const fixture = selector?.fixture.kind === 'ready' ? selector.fixture : null;
  const fixtureLabel = t('editor.studyArea.fixtureLabel');
  const plans = useMemo(() => boxLayers({ fixture: fixtureLabel }), [fixtureLabel]);
  const group = useLayerGroup(port, fixture !== null, SOURCES, plans);
  const extent = useMemo(() => (fixture === null ? null : boxExtent(fixture.boundary)), [fixture]);
  const draft = selector?.draft ?? null;
  const valid = selector?.validation?.valid ?? false;
  const fitted = useRef(false);

  useEffect(() => {
    const g = group.current;
    if (g === null || extent === null) return;
    g.setData({ [AUX_SRC.box]: boxSourceData(draft, extent, valid) });
  }, [group, extent, draft, valid, port]);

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

  // Pointer down and up set the corners (18.4).
  useEffect(() => {
    if (port === null || extent === null) return undefined;
    let start: [number, number] | null = null;
    const down = (event: PointerEvent): void => {
      start = [event.lngLat.lng, event.lngLat.lat];
    };
    const up = (event: PointerEvent): void => {
      if (start === null) return;
      const end: [number, number] = [event.lngLat.lng, event.lngLat.lat];
      const from = start;
      start = null;
      if (from[0] === end[0] || from[1] === end[1]) return;
      dispatch({ type: 'studyAreaBox', draft: boxFromCorners(from, end) });
    };
    port.dragPan?.disable();
    port.on('mousedown', down);
    port.on('mouseup', up);
    return () => {
      port.off('mousedown', down);
      port.off('mouseup', up);
      port.dragPan?.enable();
    };
  }, [port, extent, dispatch]);

  return null;
}
