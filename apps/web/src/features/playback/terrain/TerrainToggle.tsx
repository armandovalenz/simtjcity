// Terrain controls (Requirements 14.2, 14.3, 14.6, 14.7, 14.15, 14.18). A native `button` with
// `aria-pressed`, the visible label equal to its accessible name, one announcement per user change.
import { Fragment, type ReactElement } from 'react';
import { announce, Button, useT } from '../../../shared';
import { parseAttributionHtml } from './attribution-html';
import type { TerrainState } from './terrain-controller';

export interface TerrainToggleProps {
  state: TerrainState;
  onSet: (on: boolean) => void;
}

export function TerrainToggle({ state, onSet }: TerrainToggleProps): ReactElement {
  const t = useT();
  const pressed = state === 'on';
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        aria-pressed={pressed}
        disabled={state === 'unavailable'}
        onClick={() => {
          const next = !pressed;
          onSet(next);
          announce(t(next ? 'playback.terrainOn' : 'playback.terrainOff'));
        }}
      >
        {t('playback.terrain')}
      </Button>
      {state === 'unavailable' ? (
        <p className="m-0 text-xs text-muted">{t('playback.terrainUnavailable')}</p>
      ) : null}
      {state === 'failed' ? (
        <p role="status" className="m-0 text-xs text-danger-text">
          {t('playback.terrainFailed')}
        </p>
      ) : null}
    </div>
  );
}

export function TerrainNote({ visible }: { visible: boolean }): ReactElement | null {
  const t = useT();
  return visible ? <p className="text-sm text-muted">{t('playback.terrainNote')}</p> : null;
}

/** Terrain source attribution next to the shell attribution, while terrain is on. */
export function TerrainAttribution({ html }: { html: string | null }): ReactElement | null {
  if (html === null) return null;
  const segments = parseAttributionHtml(html);
  if (segments.length === 0) return null;
  return (
    <p className="m-0 mt-1 text-xs text-muted">
      {segments.map((s, i) => (
        <Fragment key={`${s.kind}:${String(i)}`}>
          {s.kind === 'link' ? (
            <a href={s.href} target="_blank" rel="noopener noreferrer">
              {s.text}
            </a>
          ) : (
            s.text
          )}{' '}
        </Fragment>
      ))}
    </p>
  );
}
