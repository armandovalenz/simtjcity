// Project overview at `/projects/:projectId` (Requirements 21.1, 21.2; WS-7; design 01). Header
// with breadcrumb and actions, KPI cards, scenarios and study areas, recent runs. Every number is
// a count of what the API returned. A list that cannot be read shows an error state, not a zero.
// "Delete project" exists only for a Role that holds `project.delete`.
import type { ContractOf } from '@simtj/contracts';
import { useId, useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDateTime, formatNumber } from '../../shared/i18n/format';
import { useLocale, useT, type MessageKey } from '../../shared/i18n/i18n';
import { Breadcrumb, Button, KpiCard, Panel, StatusPill, buttonClass, cx } from '../../shared/ui';
import { useCan } from '../../shared/session/permission-check';
import { useProject } from '../guard/project-context';
import { ROUTE_PERMISSION_TABLE } from '../guard/route-permissions';
import { tabPath } from '../layout/PrimaryNav';
import { DeleteProjectDialog } from './DeleteProjectDialog';
import {
  OVERVIEW_RUN_SCENARIO_CAP,
  OVERVIEW_RUNS_PER_SCENARIO,
  useOverviewData,
  type Loaded,
} from './use-overview-data';

type Run = ContractOf<'Run'>;
const RECENT_RUNS_SHOWN = OVERVIEW_RUNS_PER_SCENARIO;
const ACTIVE: ReadonlySet<Run['status']> = new Set([
  'CREATED',
  'VALIDATING',
  'QUEUED',
  'PREPARING',
  'RUNNING',
  'FINALIZING',
]);
const TH = 'px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-muted';
const TD = 'px-3 py-2 align-top';
const MONO = 'font-mono text-xs break-all';

function livePath(projectId: string, runId: string): string {
  return ROUTE_PERMISSION_TABLE.live.path
    .replace(':projectId', encodeURIComponent(projectId))
    .replace(':runId', encodeURIComponent(runId));
}

export function ProjectOverview(): ReactElement {
  const t = useT();
  const [locale] = useLocale();
  const project = useProject();
  const canDelete = useCan('project.delete');
  const canReplay = useCan('run.replay');
  const [dialogOpen, setDialogOpen] = useState(false);
  const data = useOverviewData(project.projectId);
  const reasonId = useId();
  const count = (n: number, more: boolean): string =>
    `${formatNumber(locale, n)}${more ? '+' : ''}`;
  const kpi = (list: Loaded<unknown>): string =>
    list.kind === 'ready'
      ? count(list.items.length, list.more)
      : list.kind === 'loading'
        ? '…'
        : t('projects.kpiUnavailable');
  const readyAreas =
    data.areas.kind === 'ready'
      ? data.areas.items.filter((a) => a.status === 'READY').length
      : null;
  const scenarioName = (id: string): string =>
    (data.scenarios.kind === 'ready'
      ? data.scenarios.items.find((s) => s.scenarioId === id)?.name
      : undefined) ?? id;
  const more = (shown: number): string => t('projects.listMore', { count: String(shown) });
  const planPath = tabPath('plan', project.projectId);
  const date = (iso: string): string => formatDateTime(locale, iso);

  return (
    <div className="mx-auto w-full max-w-7xl px-6 py-6">
      <Breadcrumb
        label={t('projects.breadcrumbLabel')}
        items={[{ label: t('projects.pickerHeading'), to: '/projects' }, { label: project.name }]}
      />
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="m-0 break-words">{project.name}</h1>
          <p className="mt-1 text-muted">
            {t('projects.createdOn', { date: date(project.createdAt) })}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          {/* Run launch is not delivered, so the primary action says why it is off. */}
          <Button variant="primary" disabled aria-describedby={reasonId}>
            {t('projects.runAction')}
          </Button>
          <p id={reasonId} className="m-0 max-w-xs text-right text-xs text-muted">
            {t('projects.runDisabledReason')}
          </p>
        </div>
      </div>

      <section aria-labelledby="kpi-heading" className="mb-6">
        <h2 id="kpi-heading" className="sr-only">
          {t('projects.kpiHeading')}
        </h2>
        <dl className="m-0 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <KpiCard
            label={t('projects.kpiAreas')}
            value={kpi(data.areas)}
            note={
              readyAreas === null
                ? undefined
                : t('projects.kpiAreasReady', { ready: String(readyAreas) })
            }
          />
          <KpiCard label={t('projects.kpiScenarios')} value={kpi(data.scenarios)} />
          <KpiCard
            label={t('projects.kpiRuns')}
            value={kpi(data.runs)}
            note={t('projects.kpiRunsNote', { count: String(OVERVIEW_RUN_SCENARIO_CAP) })}
          />
        </dl>
      </section>

      <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <ListPanel
          className="lg:col-span-2"
          heading={t('projects.scenariosHeading')}
          list={data.scenarios}
          emptyText={t('projects.scenariosEmpty')}
          moreText={more}
        >
          {(items) => (
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th scope="col" className={TH}>
                    {t('projects.colName')}
                  </th>
                  <th scope="col" className={TH}>
                    {t('projects.colId')}
                  </th>
                  <th scope="col" className={TH}>
                    {t('projects.colVersion')}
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
                {items.map((s) => (
                  <tr key={s.scenarioId} className="border-b border-line last:border-b-0">
                    <th scope="row" className={cx(TD, 'text-left font-medium')}>
                      {s.name}
                    </th>
                    <td className={cx(TD, MONO)}>{s.scenarioId}</td>
                    <td className={cx(TD, MONO)}>{s.headVersionId}</td>
                    <td className={TD}>{date(s.createdAt)}</td>
                    <td className={TD}>
                      <Link to={planPath} className={buttonClass('secondary', 'no-underline')}>
                        {t('projects.openPlan')}
                        <span className="sr-only"> {s.name}</span>
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </ListPanel>

        <ListPanel
          heading={t('projects.areasHeading')}
          list={data.areas}
          emptyText={t('projects.areasEmpty')}
          moreText={more}
        >
          {(items) => (
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {items.map((a) => (
                <li key={a.areaId} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block break-words font-medium">{a.name}</span>
                    <span className={cx('block text-muted', MONO)}>{a.areaId}</span>
                  </span>
                  <StatusPill tone={a.status === 'FAILED' ? 'danger' : 'neutral'}>
                    {t(`projects.areaStatus.${a.status}` as MessageKey)}
                  </StatusPill>
                </li>
              ))}
            </ul>
          )}
        </ListPanel>
      </div>

      <ListPanel
        className="mb-6"
        heading={t('projects.runsHeading')}
        list={data.runs}
        emptyText={t('projects.runsEmpty')}
        moreText={() => t('projects.kpiRunsNote', { count: String(OVERVIEW_RUN_SCENARIO_CAP) })}
      >
        {(items) => (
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
                  {t('projects.colVersion')}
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
              {items.slice(0, RECENT_RUNS_SHOWN).map((r) => (
                <tr key={r.runId} className="border-b border-line last:border-b-0">
                  <th scope="row" className={cx(TD, 'text-left font-normal', MONO)}>
                    {r.runId}
                  </th>
                  <td className={TD}>{scenarioName(r.scenarioId)}</td>
                  <td className={cx(TD, MONO)}>{r.scenarioVersionId}</td>
                  <td className={TD}>
                    <StatusPill tone={r.status === 'FAILED' ? 'danger' : 'neutral'}>
                      {t(`projects.runStatus.${r.status}` as MessageKey)}
                    </StatusPill>
                  </td>
                  <td className={TD}>{date(r.createdAt)}</td>
                  <td className={TD}>
                    {canReplay && (ACTIVE.has(r.status) || r.status === 'SUCCEEDED') ? (
                      <Link
                        to={
                          ACTIVE.has(r.status)
                            ? livePath(project.projectId, r.runId)
                            : tabPath('simulate', project.projectId)
                        }
                        className={buttonClass('secondary', 'no-underline')}
                      >
                        {t(ACTIVE.has(r.status) ? 'projects.openLive' : 'projects.openReplay')}
                        <span className="sr-only"> {r.runId}</span>
                      </Link>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </ListPanel>

      {canDelete ? (
        <Panel className="max-w-xl" aria-labelledby="manage-heading">
          <h2 id="manage-heading" className="mt-0 text-base">
            {t('projects.manageHeading')}
          </h2>
          <Button
            variant="danger"
            onClick={() => {
              setDialogOpen(true);
            }}
          >
            {t('projects.deleteAction')}
          </Button>
        </Panel>
      ) : null}
      {canDelete && dialogOpen ? (
        <DeleteProjectDialog
          project={project}
          onClose={() => {
            setDialogOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

interface ListPanelProps<T> {
  heading: string;
  list: Loaded<T>;
  emptyText: string;
  moreText: (shown: number) => string;
  className?: string;
  children: (items: readonly T[]) => ReactNode;
}

function ListPanel<T>({
  heading,
  list,
  emptyText,
  moreText,
  className,
  children,
}: ListPanelProps<T>): ReactElement {
  const t = useT();
  const id = useId();
  return (
    <Panel aria-labelledby={id} className={cx('min-w-0 overflow-x-auto', className)}>
      <h2 id={id} className="mt-0 text-base">
        {heading}
      </h2>
      {list.kind === 'loading' ? (
        <p role="status" className="m-0 text-muted">
          {t('common.loading')}
        </p>
      ) : list.kind === 'error' ? (
        <p role="alert" className="m-0 text-danger-text">
          {t('projects.listFailed')}
        </p>
      ) : list.items.length === 0 ? (
        <p className="m-0 text-muted">{emptyText}</p>
      ) : (
        <>
          {children(list.items)}
          {list.more ? (
            <p className="mb-0 mt-3 text-xs text-muted">{moreText(list.items.length)}</p>
          ) : null}
        </>
      )}
    </Panel>
  );
}
