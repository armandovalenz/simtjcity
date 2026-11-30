// The project's runs as a table: one row per run with the actions that fit its status. Three
// densities share it: `overview` (first rows + "View all runs"), `full` (filters + "Load more") and
// `picker` (running and succeeded runs only, for the Simulate 3D tab without a run). Rows come from
// `useProjectRuns`; nothing is invented, and a failed read is an error state, not an empty list.
import { useId, useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { Icon } from '../../shared/icons/Icon';
import { InProgressIcon } from '../../shared/icons/InProgressIcon';
import type { IconName } from '../../shared/icons/icon-data';
import { formatDateTime } from '../../shared/i18n/format';
import { useLocale, useT, type MessageKey } from '../../shared/i18n/i18n';
import { Button, Panel, SelectField, StatusPill, buttonClass, cx } from '../../shared/ui';
import { useCan } from '../../shared/session/permission-check';
import { livePath, runsPath } from '../paths';
import {
  OVERVIEW_RUNS_SHOWN,
  STATUS_FILTERS,
  filterRuns,
  isInProgress,
  pickerRuns,
  replayHref,
  runActions,
  scenarioEditorHref,
  shortRunId,
  type Run,
  type RunActionKind,
  type StatusFilter,
} from './project-runs-model';
import type { ProjectRuns } from './use-project-runs';

export type RunsListVariant = 'overview' | 'full' | 'picker';

const TH = 'px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-muted';
const TD = 'px-3 py-2 align-top';
const MONO = 'font-mono text-xs break-all';

const FILTER_LABEL: Readonly<Record<StatusFilter, MessageKey>> = {
  all: 'projects.runsFilterAll',
  inProgress: 'projects.runsInProgress',
  succeeded: 'projects.runsFilterSucceeded',
  failed: 'projects.runsFilterFailed',
};

const ACTION: Readonly<
  Record<RunActionKind, { readonly icon: IconName; readonly label: MessageKey }>
> = {
  watch: { icon: 'activity', label: 'projects.runsWatchLive' },
  replay3d: { icon: 'box', label: 'projects.runsReplay3d' },
  replay2d: { icon: 'map', label: 'projects.runsReplay2d' },
  details: { icon: 'info', label: 'projects.runsDetails' },
};

function actionHref(kind: RunActionKind, projectId: string, runId: string): string {
  switch (kind) {
    case 'watch':
    case 'details':
      return livePath(projectId, runId);
    case 'replay3d':
      return replayHref(projectId, runId, '3d');
    case 'replay2d':
      return replayHref(projectId, runId, '2d');
  }
}

export interface ProjectRunsListProps {
  readonly projectId: string;
  readonly runs: ProjectRuns;
  readonly variant: RunsListVariant;
  /** Heading text; the heading is an `h2` and names the region. */
  readonly heading: string;
  readonly className?: string;
}

export function ProjectRunsList(props: ProjectRunsListProps): ReactElement {
  const { projectId, runs, variant, heading, className } = props;
  const t = useT();
  const [locale] = useLocale();
  const canReplay = useCan('run.replay');
  const headingId = useId();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [scenarioFilter, setScenarioFilter] = useState<string>('');
  const state = runs.state;
  const full = variant === 'full';

  let body: ReactElement;
  if (state.kind === 'loading') {
    body = (
      <p role="status" className="m-0 text-muted">
        {t('common.loading')}
      </p>
    );
  } else if (state.kind === 'error') {
    body = (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-danger-text">
        <span>{t('projects.listFailed')}</span>
        <Button onClick={runs.reload}>{t('common.retry')}</Button>
      </div>
    );
  } else {
    const names = new Map(state.scenarios.map((s) => [s.scenarioId, s.name]));
    const nameOf = (r: Run): string => names.get(r.scenarioId) ?? r.scenarioId;
    const base = variant === 'picker' ? pickerRuns(state.runs) : state.runs;
    const filtered = full
      ? filterRuns(base, { status: statusFilter, scenarioId: scenarioFilter || null })
      : base;
    const shown = full ? filtered : filtered.slice(0, OVERVIEW_RUNS_SHOWN);
    const hiddenCount = filtered.length - shown.length;
    body = (
      <>
        {full ? (
          <div className="mb-3 flex flex-wrap items-end gap-4">
            <SelectField
              label={t('projects.runsFilterStatus')}
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.currentTarget.value as StatusFilter);
              }}
            >
              {STATUS_FILTERS.map((f) => (
                <option key={f} value={f}>
                  {t(FILTER_LABEL[f])}
                </option>
              ))}
            </SelectField>
            <SelectField
              label={t('projects.runsFilterScenario')}
              value={scenarioFilter}
              onChange={(e) => {
                setScenarioFilter(e.currentTarget.value);
              }}
            >
              <option value="">{t('projects.runsFilterAllScenarios')}</option>
              {state.scenarios.map((s) => (
                <option key={s.scenarioId} value={s.scenarioId}>
                  {s.name}
                </option>
              ))}
            </SelectField>
          </div>
        ) : null}
        {shown.length === 0 ? (
          <p className="m-0 text-muted">
            {state.runs.length === 0 ? t('projects.runsEmpty') : t('projects.runsNoMatch')}
          </p>
        ) : (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className={TH}>
                  {t('projects.colId')}
                </th>
                <th scope="col" className={TH}>
                  {t('projects.colScenario')}
                </th>
                <th scope="col" className={TH}>
                  {t('projects.colRunVersion')}
                </th>
                <th scope="col" className={TH}>
                  {t('projects.colStatus')}
                </th>
                <th scope="col" className={TH}>
                  {t('projects.colCreated')}
                </th>
                <th scope="col" className={TH}>
                  {t('projects.colActions')}
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr
                  key={r.runId}
                  data-testid="run-row"
                  data-status={r.status}
                  className="border-b border-line last:border-b-0"
                >
                  <th scope="row" className={cx(TD, 'text-left font-normal', MONO)}>
                    <span title={r.runId}>{shortRunId(r.runId)}</span>
                    <span className="sr-only"> {r.runId}</span>
                  </th>
                  <td className={TD}>
                    <Link
                      to={scenarioEditorHref(projectId, r.scenarioId, r.scenarioVersionId)}
                      className="break-words"
                    >
                      {nameOf(r)}
                    </Link>
                  </td>
                  <td className={cx(TD, MONO)}>{r.scenarioVersionId}</td>
                  <td className={TD}>
                    <StatusPill
                      tone={r.status === 'FAILED' ? 'danger' : 'neutral'}
                      inProgress={isInProgress(r.status)}
                    >
                      {t(`projects.runStatus.${r.status}` as MessageKey)}
                    </StatusPill>
                  </td>
                  <td className={TD}>{formatDateTime(locale, r.createdAt)}</td>
                  <td className={TD}>
                    <div className="flex flex-wrap gap-2">
                      {runActions(r.status, canReplay).map((kind) => (
                        <Link
                          key={kind}
                          to={actionHref(kind, projectId, r.runId)}
                          data-action={kind}
                          className={buttonClass(
                            kind === 'watch' ? 'primary' : 'secondary',
                            'no-underline',
                          )}
                        >
                          {kind === 'watch' ? (
                            <InProgressIcon />
                          ) : (
                            <Icon name={ACTION[kind].icon} />
                          )}
                          {t(ACTION[kind].label)}
                          <span className="sr-only"> {r.runId}</span>
                        </Link>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {state.error !== null ? (
          <p role="alert" className="mb-0 mt-3 text-sm text-danger-text">
            {t('projects.listFailed')}
          </p>
        ) : null}
        {full && state.more ? (
          <div className="mt-3">
            <Button onClick={runs.loadMore} disabled={state.loadingMore}>
              {state.loadingMore ? t('common.loading') : t('common.loadMore')}
            </Button>
          </div>
        ) : null}
        {!full && state.more ? (
          <p className="mb-0 mt-3 text-xs text-muted">{t('projects.runsMoreNote')}</p>
        ) : null}
        {!full && (hiddenCount > 0 || state.runs.length > 0 || state.more) ? (
          <p className="mb-0 mt-3 text-sm">
            <Link to={runsPath(projectId)}>{t('projects.runsViewAll')}</Link>
          </p>
        ) : null}
        {state.runs.some((r) => isInProgress(r.status)) ? (
          <p className="mb-0 mt-3 text-xs text-muted">{t('projects.runsPollNote')}</p>
        ) : null}
      </>
    );
  }

  return (
    <Panel aria-labelledby={headingId} className={cx('min-w-0 overflow-x-auto', className)}>
      <h2 id={headingId} className="mt-0 text-base">
        {heading}
      </h2>
      {variant === 'picker' ? (
        <p className="mt-0 text-sm text-muted">{t('projects.runsPickerHint')}</p>
      ) : null}
      {body}
    </Panel>
  );
}
