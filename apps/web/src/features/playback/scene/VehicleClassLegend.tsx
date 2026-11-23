// Vehicle_Class_Legend (Requirements 11.6, 11.7, 13). A labeled list of the vehicle types present
// at the current time with their swatch color and count, then the transit note and its hint.
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import type { LegendRow, TransitMessage } from '@simtj/playback';
import { Icon, useT, type IconName } from '../../../shared';
import { useSceneT } from './scene-catalog';

// Shape plus color: the icon names the class, the swatch repeats the layer color.
function iconFor(key: string): IconName {
  if (key.includes('bus')) return 'bus';
  if (key.includes('truck') || key.includes('trailer') || key.includes('delivery')) return 'truck';
  if (key.includes('bike') || key.includes('bicycle') || key.includes('motorcycle')) return 'bike';
  return 'car';
}
export interface VehicleClassLegendProps {
  rows: readonly LegendRow[];
  transit: TransitMessage;
  /** Where the Transit_Hint link goes: the editor for the scenario version of the run. */
  editorHref: string;
  /** Inside a floating panel: no card chrome of its own. */
  embedded?: boolean;
}

export function VehicleClassLegend({
  rows,
  transit,
  editorHref,
  embedded = false,
}: VehicleClassLegendProps): ReactElement {
  const t = useT();
  const st = useSceneT();
  return (
    <section
      aria-labelledby="pb-scene-legend-title"
      className={
        embedded
          ? 'text-xs'
          : 'max-w-72 rounded-md border border-map-overlay-line bg-map-overlay p-2 text-xs shadow-overlay'
      }
    >
      <h3 id="pb-scene-legend-title" className="m-0 mb-1 font-medium">
        <Icon name="layers" size={14} className="me-1 inline align-text-bottom" />
        {st('scene.legendTitle')}
      </h3>
      <ul className="m-0 list-none p-0">
        {rows.map((row) => (
          <li key={row.key} className="flex items-center gap-2">
            <Icon name={iconFor(row.key)} size={14} />
            <span
              aria-hidden="true"
              className="inline-block size-3 rounded-sm border border-line"
              style={{ backgroundColor: row.color }}
            />
            <span>
              {st('scene.legendRow', { label: t(row.labelKey), count: String(row.count) })}
            </span>
          </li>
        ))}
      </ul>
      {transit === 'none' ? null : (
        <div className="mt-2 flex flex-col gap-1">
          <p className="m-0">
            {transit === 'noTransitLines'
              ? st('scene.noTransit')
              : transit === 'transitUndetermined'
                ? st('scene.transitUndetermined')
                : st('scene.transitNoBus')}
          </p>
          {transit === 'noTransitLines' ? (
            <p className="m-0 text-muted">
              {st('scene.transitHint')}{' '}
              <Link to={editorHref} className="underline">
                {st('scene.transitHintLink')}
              </Link>
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}
