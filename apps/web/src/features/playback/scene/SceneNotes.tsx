// Notes of the scene: Fallback_Note, Signals_Unavailable_Note, geometry and signal errors, and
// "Loading signal states" (Requirements 3, 8, 10). Announcements are made by the caller, once per
// user action, never from here and never per clock tick (17.3).
import type { ReactElement } from 'react';
import { ErrorMessage, useT } from '../../../shared';
import type { ClientError } from '../../../shared/api/types';
import { useSceneT } from './scene-catalog';
import type { SignalFailure } from './signals-controller';

export interface SceneNotesModel {
  /** The Simplified_Roads_Layer is shown instead of the SUMO geometry (3.1, 3.6). */
  fallback: boolean;
  /** The document failed the size check or the contract (4.2). */
  geometryInvalid: boolean;
  /** A read failure other than NOT_FOUND (3.5). */
  failed: { error: ClientError | null } | null;
  /** `roads.geojson` could not be read either (3.4). */
  roadsUnavailable: boolean;
  /** The Signals_Unavailable_Note (10.1). */
  signalsUnavailable: boolean;
  signalFailure: SignalFailure | null;
  signalsLoading: boolean;
  correlationId: string;
}

export function SceneNotes({ model }: { model: SceneNotesModel }): ReactElement | null {
  const st = useSceneT();
  const t = useT();
  const items: ReactElement[] = [];
  const reference = (
    <span className="ml-1 font-mono">
      {t('errors.reference', { correlationId: model.correlationId })}
    </span>
  );
  if (model.failed !== null) {
    items.push(
      <li key="failed">
        {model.failed.error === null ? (
          t('errors.unknown')
        ) : (
          <ErrorMessage error={model.failed.error} />
        )}
        {model.failed.error === null ? reference : null}
      </li>,
    );
  }
  if (model.geometryInvalid) {
    items.push(
      <li key="invalid">
        {st('scene.geometryInvalid')}
        {reference}
      </li>,
    );
  }
  if (model.fallback) items.push(<li key="fallback">{st('scene.fallbackNote')}</li>);
  if (model.roadsUnavailable) {
    items.push(
      <li key="roads">
        {st('scene.roadsUnavailable')}
        {reference}
      </li>,
    );
  }
  if (model.signalFailure === 'checksum') {
    items.push(
      <li key="sig-checksum">
        {st('scene.signalChecksum')}
        {reference}
      </li>,
    );
  } else if (model.signalFailure === 'invalid') {
    items.push(
      <li key="sig-invalid">
        {st('scene.signalInvalid')}
        {reference}
      </li>,
    );
  }
  if (model.signalsUnavailable)
    items.push(<li key="sig-unavailable">{st('scene.signalsUnavailable')}</li>);
  if (model.signalsLoading) items.push(<li key="sig-loading">{st('scene.signalsLoading')}</li>);
  if (items.length === 0) return null;
  return (
    <ul className="m-0 flex max-w-72 list-none flex-col gap-1 rounded-md border border-map-overlay-line bg-map-overlay p-2 text-xs text-muted shadow-overlay">
      {items}
    </ul>
  );
}
