// TransitRoutesPanel: the toggle, the legend with per-operator checkboxes, the reference-data
// disclosure and the details of the selected route or terminal. Native controls only, so the
// keyboard and screen reader path needs no custom handling. The route and terminal list is the
// keyboard alternative to clicking the map.
import { useId, type ReactElement } from 'react';
import { useLocale, useT, type MessageKey } from '../i18n/i18n';
import { formatPercent } from '../i18n/format';
import {
  findSelected,
  pickerValue,
  routePickerGroups,
  selectionFromPickerValue,
  terminalPickerOptions,
} from './transit-details';
import { deriveTransitVisibility, operatorColors } from './transit-visibility';
import type { TransitRoutesController } from './use-transit-routes';

export interface TransitRoutesPanelProps {
  controller: TransitRoutesController;
}

const TIER_KEYS = {
  good: 'map.transit.tier.good',
  review: 'map.transit.tier.review',
  failed: 'map.transit.tier.failed',
} as const satisfies Record<string, MessageKey>;
const MODE_KEYS = {
  bus: 'map.transit.mode.bus',
  share_taxi: 'map.transit.mode.shareTaxi',
} as const satisfies Record<string, MessageKey>;
const KIND_KEYS = {
  BASE: 'map.transit.terminalBase',
  EXCLUDED: 'map.transit.terminalExcluded',
} as const satisfies Record<string, MessageKey>;

function Swatch({ color, style }: { color: string; style?: 'solid' | 'dashed' | 'dotted' }) {
  return (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-block',
        width: 22,
        height: 0,
        borderTop: `4px ${style ?? 'solid'} ${color}`,
        marginInlineEnd: 6,
        verticalAlign: 'middle',
      }}
    />
  );
}

export function TransitRoutesPanel({ controller }: TransitRoutesPanelProps): ReactElement {
  const t = useT();
  const [locale] = useLocale();
  const titleId = useId();
  const detailsId = useId();
  const { ui, catalog } = controller;
  const data = catalog.data;
  const operators = data?.operators ?? [];
  const colors = operatorColors(operators);
  const visibility = deriveTransitVisibility({
    enabled: ui.enabled,
    operators,
    hiddenOperators: ui.hiddenOperators,
  });
  const selected = findSelected(data, ui.selection);
  const routeCounts = new Map<string, number>();
  for (const { properties } of data?.routes.features ?? []) {
    routeCounts.set(properties.operator, (routeCounts.get(properties.operator) ?? 0) + 1);
  }
  const groups = data === null ? [] : routePickerGroups(data, visibility.visibleOperators);
  const terminals = data === null ? [] : terminalPickerOptions(data, visibility.visibleOperators);

  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId}>{t('map.transit.title')}</h3>
      <button
        type="button"
        aria-pressed={ui.enabled}
        onClick={() => {
          controller.setEnabled(!ui.enabled);
        }}
      >
        {t('map.transit.toggle')}
      </button>
      {ui.enabled && catalog.status === 'loading' ? (
        <p role="status">{t('map.transit.loading')}</p>
      ) : null}
      {ui.enabled && catalog.status === 'unavailable' ? (
        <p role="status">{t('map.transit.unavailable')}</p>
      ) : null}
      {ui.enabled && catalog.status === 'error' ? (
        <div role="alert">
          <p>{t('map.transit.error')}</p>
          <button type="button" onClick={catalog.retry}>
            {t('map.transit.retry')}
          </button>
        </div>
      ) : null}
      {ui.enabled && catalog.status === 'ready' && data !== null ? (
        <>
          <p>{t('map.transit.disclosure')}</p>
          <fieldset>
            <legend>{t('map.transit.operators')}</legend>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {operators.map((operator) => (
                <li key={operator}>
                  <label>
                    <input
                      type="checkbox"
                      checked={!ui.hiddenOperators.includes(operator)}
                      onChange={(event) => {
                        controller.setOperatorVisible(operator, event.target.checked);
                      }}
                    />
                    <Swatch color={colors[operator] ?? '#777777'} />
                    {t('map.transit.operatorOption', {
                      name: operator,
                      count: String(routeCounts.get(operator) ?? 0),
                    })}
                  </label>
                </li>
              ))}
            </ul>
            {ui.hiddenOperators.length > 0 ? (
              <button type="button" onClick={controller.showAllOperators}>
                {t('map.transit.showAll')}
              </button>
            ) : null}
          </fieldset>
          <section aria-label={t('map.transit.matchLegend')}>
            <h4>{t('map.transit.matchLegend')}</h4>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              <li>
                <Swatch color="currentColor" />
                {t('map.transit.tier.good')}
              </li>
              <li>
                <Swatch color="currentColor" style="dashed" />
                {t('map.transit.tier.review')}
              </li>
              <li>
                <Swatch color="currentColor" style="dotted" />
                {t('map.transit.tier.failed')}
              </li>
            </ul>
          </section>
          {data.skippedRoutes + data.skippedTerminals > 0 ? (
            <p role="status">
              {t('map.transit.skipped', {
                count: String(data.skippedRoutes + data.skippedTerminals),
              })}
            </p>
          ) : null}
          <label>
            {t('map.transit.pick')}
            <select
              value={pickerValue(ui.selection)}
              aria-controls={detailsId}
              onChange={(event) => {
                const value = event.target.value;
                if (value === '') {
                  controller.select(null);
                  return;
                }
                const selection = selectionFromPickerValue(data, value);
                if (selection === null) return;
                const item = findSelected(data, selection);
                controller.select(selection, item?.properties.name);
              }}
            >
              <option value="">{t('map.transit.pickNone')}</option>
              {groups.map((group) => (
                <optgroup key={group.operator} label={group.operator}>
                  {group.routes.map((route) => (
                    <option key={route.value} value={route.value}>
                      {route.name}
                    </option>
                  ))}
                </optgroup>
              ))}
              {terminals.length > 0 ? (
                <optgroup label={t('map.transit.terminals')}>
                  {terminals.map((terminal) => (
                    <option key={terminal.value} value={terminal.value}>
                      {terminal.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
          </label>
        </>
      ) : null}
      <div id={detailsId}>
        {ui.enabled && selected !== null ? (
          <section aria-label={t('map.transit.details')}>
            <h4>{selected.properties.name}</h4>
            <dl>
              <dt>{t('map.transit.operator')}</dt>
              <dd>{selected.properties.operator}</dd>
              {selected.kind === 'route' ? (
                <>
                  <dt>{t('map.transit.mode')}</dt>
                  <dd>{t(MODE_KEYS[selected.properties.mode])}</dd>
                  <dt>{t('map.transit.match')}</dt>
                  <dd>
                    {t('map.transit.matchValue', {
                      quality: t(TIER_KEYS[selected.properties.tier]),
                      percent: formatPercent(locale, selected.properties.matchedRatio),
                    })}
                  </dd>
                  <dt>{t('map.transit.fare')}</dt>
                  <dd>{selected.properties.fareText ?? t('map.transit.notProvided')}</dd>
                  <dt>{t('map.transit.schedule')}</dt>
                  <dd>{selected.properties.scheduleText ?? t('map.transit.notProvided')}</dd>
                </>
              ) : (
                <>
                  <dt>{t('map.transit.kind')}</dt>
                  <dd>{t(KIND_KEYS[selected.properties.kind])}</dd>
                </>
              )}
            </dl>
            <button
              type="button"
              onClick={() => {
                controller.select(null);
              }}
            >
              {t('map.transit.clear')}
            </button>
          </section>
        ) : null}
      </div>
    </section>
  );
}
