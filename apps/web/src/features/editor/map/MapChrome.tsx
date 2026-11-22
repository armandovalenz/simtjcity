// Map chrome of the editing mockups (design/screens/02-editor-2d-roads): the study-area chip at the
// top left, zoom / fit / layers controls at the top right, a scale bar and the legend at the bottom.
// Everything here is supplementary to the side panel and the Feature_List, so the buttons are the
// only part exposed to assistive technology (each has a name); the chip, scale and legend are text.
// No projection, coordinate system or traffic value is shown (geospatial.md, product.md).
import { useEffect, useState, type ReactElement } from 'react';
import { useMap } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { useTool } from '../panels/tool-context';
import { useEditorState } from '../session/store';
import type { MapPort } from './map-port';
import { MAP_COLOR } from './palette';
import { scaleBar } from './cursor-store';
import { MapKey } from './MapKey';

const BUTTON =
  'flex size-9 items-center justify-center bg-raised text-on-surface hover:bg-sunken focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus';
const ICON = {
  zoomIn: 'M12 5v14M5 12h14',
  zoomOut: 'M5 12h14',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  layers: 'M12 3l9 5-9 5-9-5zm-9 9l9 5 9-5',
} as const;

function Icon({ path }: { readonly path: string }): ReactElement {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}

export function MapChrome(): ReactElement | null {
  const { map, status } = useMap();
  const te = useEditorT();
  const area = useEditorState().area;
  const { setTool } = useTool();
  const port = map === null || status !== 'ready' ? null : (map as unknown as MapPort);
  const [view, setView] = useState({ zoom: 13, lat: 32.53 });
  useEffect(() => {
    if (port === null) return undefined;
    const sync = (): void => {
      setView({ zoom: port.getZoom(), lat: port.getCenter().lat });
    };
    sync();
    port.on('move', sync);
    return () => {
      port.off('move', sync);
    };
  }, [port]);
  if (area === null) return null;
  const zoomBy = (delta: number): void => {
    if (port === null) return;
    const c = port.getCenter();
    port.easeTo({ center: [c.lng, c.lat], zoom: port.getZoom() + delta });
  };
  const fit = (): void => {
    const [west, south, east, north] = area.area.bboxWgs84;
    port?.fitBounds(
      [
        [west, south],
        [east, north],
      ],
      { padding: 32 },
    );
  };
  const bar = scaleBar(view.zoom, view.lat);
  const controls: ReadonlyArray<{
    readonly key: 'zoomIn' | 'zoomOut' | 'fit' | 'layers';
    readonly label: string;
    readonly run: () => void;
  }> = [
    {
      key: 'zoomIn',
      label: te('editor.v3.chrome.zoomIn'),
      run: () => {
        zoomBy(1);
      },
    },
    {
      key: 'zoomOut',
      label: te('editor.v3.chrome.zoomOut'),
      run: () => {
        zoomBy(-1);
      },
    },
    { key: 'fit', label: te('editor.v3.chrome.fit'), run: fit },
    {
      key: 'layers',
      label: te('editor.v3.chrome.layers'),
      run: () => {
        setTool('layers');
      },
    },
  ];
  return (
    <>
      <div
        data-testid="area-chip"
        className="pointer-events-none absolute left-3 top-3 z-10 max-w-[60%] rounded-md border border-line bg-raised px-3 py-1 shadow-md"
      >
        <p className="m-0 text-[10px] font-semibold uppercase tracking-wide text-muted">
          {te('editor.v3.chrome.area')}
        </p>
        <p className="m-0 truncate text-sm font-semibold text-on-surface">{area.area.name}</p>
      </div>
      <div
        role="group"
        aria-label={te('editor.v3.chrome.controls')}
        className="absolute right-3 top-3 z-10 flex flex-col divide-y divide-line overflow-hidden rounded-md border border-line shadow-md"
      >
        {controls.map((c) => (
          <button
            key={c.key}
            type="button"
            className={BUTTON}
            aria-label={c.label}
            title={c.label}
            data-control={c.key}
            onClick={c.run}
          >
            <Icon path={ICON[c.key]} />
          </button>
        ))}
      </div>
      <MapKey />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-2 left-2 z-10 flex items-end gap-3 text-[11px] text-on-surface"
      >
        <div data-testid="scale-bar" className="rounded bg-raised/90 px-2 py-1 shadow-sm">
          <div
            className="h-1.5 border-x border-b border-on-surface"
            style={{ width: Math.max(8, Math.round(bar.pixels)) }}
          />
          <span className="font-mono">
            {te('editor.v3.scale.label', { meters: String(bar.meters) })}
          </span>
        </div>
        <ul
          data-testid="map-legend"
          aria-label={te('editor.v3.legend.label')}
          className="m-0 flex list-none gap-3 rounded bg-raised/90 p-1 px-2 shadow-sm"
        >
          {(
            [
              ['legend.selected', MAP_COLOR.selected],
              ['legend.changed', MAP_COLOR.change],
              ['legend.route', MAP_COLOR.route],
            ] as const
          ).map(([key, color]) => (
            <li key={key} className="flex items-center gap-1">
              <span className="inline-block h-1 w-4 rounded" style={{ background: color }} />
              {te(`editor.v3.${key}`)}
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
