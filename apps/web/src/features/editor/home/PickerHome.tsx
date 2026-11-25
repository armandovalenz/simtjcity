// Picker home: the editor's starting point when no scenario or study area is open. It lists the
// project's study areas (status, default demand status) and scenarios (latest version, created) from
// the existing `areas.list` and `scenarios.list` endpoints, each with an Open link, and offers the
// two primary actions "New study area" and "Create scenario". Links change search params only; the
// store provider reloads the session on that change.
import type { ContractOf } from '@simtj/contracts';
import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import {
  ErrorMessage,
  buttonClass,
  useApiClient,
  useLocale,
  type ClientError,
} from '../../../shared';
import { useEditorT, type LocalMessageKey } from '../i18n/editor-messages';
import { areasList, scenariosList } from '../endpoints';
import { statusKey } from '../study-area/area-status';
import { useAvailability, useEditorState } from '../session/store';
import { BODY_TEXT, MUTED_TEXT, PANEL_HEADING, PANEL_SECTION } from '../styles';
type Area = ContractOf<'StudyArea'>;
type Scenario = ContractOf<'Scenario'>;
type Listing =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly error: ClientError }
  | {
      readonly kind: 'ready';
      readonly areas: readonly Area[];
      readonly scenarios: readonly Scenario[];
    };
const DEMAND_KEYS: Readonly<Record<string, LocalMessageKey>> = {
  PENDING: 'editor.home.demand.PENDING',
  BUILDING: 'editor.home.demand.BUILDING',
  READY: 'editor.home.demand.READY',
  FAILED: 'editor.home.demand.FAILED',
};
/** Pure: the key of the default demand status text of an area, `none` when it never started. */
export function demandStatusKey(area: Pick<Area, 'defaultDemand'>): LocalMessageKey {
  const status = area.defaultDemand?.status;
  return (status === undefined ? undefined : DEMAND_KEYS[status]) ?? 'editor.home.demand.none';
}
export const openAreaSearch = (areaId: string): string => `?areaId=${areaId}`;
export const openScenarioSearch = (scenario: Scenario): string =>
  `?scenarioId=${scenario.scenarioId}&versionId=${scenario.headVersionId}&areaId=${scenario.areaId}`;
const ROW = 'flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface px-3 py-2';
const CHIP = 'rounded-sm border border-line-strong px-2 py-0.5 text-xs font-semibold';
export function PickerHome(): ReactElement {
  const t = useEditorT();
  const api = useApiClient();
  const availability = useAvailability();
  const [locale] = useLocale();
  const [listing, setListing] = useState<Listing>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const projectId = useEditorState().projectId;
  const reload = useCallback(() => {
    setListing({ kind: 'loading' });
    setAttempt((n) => n + 1);
  }, []);
  useEffect(() => {
    let live = true;
    const params = { projectId };
    void Promise.all([api.send(areasList, { params }), api.send(scenariosList, { params })]).then(
      ([areas, scenarios]) => {
        if (!live) return;
        if (!areas.ok) setListing({ kind: 'error', error: areas.error });
        else if (!scenarios.ok) setListing({ kind: 'error', error: scenarios.error });
        else
          setListing({
            kind: 'ready',
            areas: areas.data.items,
            scenarios: scenarios.data.items,
          });
      },
    );
    return () => {
      live = false;
    };
  }, [api, projectId, attempt]);
  const canPrepare = availability['studyArea.prepare'];
  const canCreate = availability['createScenario.open'];
  const areas = listing.kind === 'ready' ? listing.areas : [];
  const scenarios = listing.kind === 'ready' ? listing.scenarios : [];
  const readyArea = areas.find((a) => a.status === 'READY');
  const areaName = (areaId: string): string =>
    areas.find((a) => a.areaId === areaId)?.name ?? areaId;
  const date = (iso: string): string =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(iso));
  return (
    <div className="flex flex-col gap-4" data-testid="picker-home">
      <p className={BODY_TEXT}>{t('editor.picker.body')}</p>
      <div className="flex flex-wrap gap-3">
        {canPrepare ? (
          <Link className={buttonClass('primary')} to={{ search: 'view=studyArea' }}>
            {t('editor.home.newArea')}
          </Link>
        ) : null}
        {canCreate && readyArea !== undefined ? (
          <Link
            className={buttonClass(canPrepare ? 'secondary' : 'primary')}
            to={{ search: openAreaSearch(readyArea.areaId) }}
            aria-label={t('editor.home.createScenarioLabel', { name: readyArea.name })}
          >
            {t('editor.home.createScenario')}
          </Link>
        ) : null}
      </div>
      {listing.kind === 'loading' ? (
        <p role="status" className={BODY_TEXT}>
          {t('editor.home.loading')}
        </p>
      ) : null}
      {listing.kind === 'error' ? (
        <div>
          <ErrorMessage error={listing.error} onRetry={reload} />
        </div>
      ) : null}
      {listing.kind === 'ready' ? (
        <>
          <section className={PANEL_SECTION} aria-labelledby="ed-home-areas">
            <h3 className={PANEL_HEADING} id="ed-home-areas">
              {t('editor.home.areasHeading')}
            </h3>
            {areas.length === 0 ? <p className={BODY_TEXT}>{t('editor.home.noAreas')}</p> : null}
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {areas.map((area) => {
                const key = statusKey(area.status);
                const status = key === null ? area.status : t(key);
                return (
                  <li key={area.areaId} className={ROW}>
                    <strong className="mr-auto">{area.name}</strong>
                    <span className={CHIP} data-status={area.status}>
                      {status}
                    </span>
                    {area.status === 'FAILED' ? (
                      <span className={MUTED_TEXT}>{t('editor.home.failedHint')}</span>
                    ) : null}
                    {area.status === 'READY' ? (
                      <>
                        <span className={MUTED_TEXT}>
                          {t('editor.home.demandLabel', { status: t(demandStatusKey(area)) })}
                        </span>
                        <Link
                          className={buttonClass('secondary')}
                          to={{ search: openAreaSearch(area.areaId) }}
                          aria-label={t('editor.home.openAreaLabel', { name: area.name })}
                        >
                          {t('editor.home.openArea')}
                        </Link>
                      </>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
          <section className={PANEL_SECTION} aria-labelledby="ed-home-scenarios">
            <h3 className={PANEL_HEADING} id="ed-home-scenarios">
              {t('editor.home.scenariosHeading')}
            </h3>
            {scenarios.length === 0 ? (
              <p className={BODY_TEXT}>
                {readyArea === undefined
                  ? t('editor.home.noReadyArea')
                  : t('editor.home.noScenarios')}
              </p>
            ) : null}
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {scenarios.map((scenario) => (
                <li key={scenario.scenarioId} className={ROW}>
                  <strong className="mr-auto">{scenario.name}</strong>
                  <span className={MUTED_TEXT}>{areaName(scenario.areaId)}</span>
                  <span className={MUTED_TEXT}>
                    {t('editor.home.scenarioMeta', {
                      versionId: scenario.headVersionId,
                      createdAt: date(scenario.createdAt),
                    })}
                  </span>
                  <Link
                    className={buttonClass('secondary')}
                    to={{ search: openScenarioSearch(scenario) }}
                    aria-label={t('editor.home.openScenarioLabel', { name: scenario.name })}
                  >
                    {t('editor.home.openScenario')}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
          <button type="button" className={buttonClass('secondary', 'self-start')} onClick={reload}>
            {t('editor.home.reload')}
          </button>
        </>
      ) : null}
    </div>
  );
}
