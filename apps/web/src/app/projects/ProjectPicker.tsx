// Project_Picker (Requirement 7). The list lives in component state built from `ApiResult` data,
// so a new session starts empty (7.6). Only the access token identifies the user (7.2).
import type { ContractOf } from '@simtj/contracts';
import { useCallback, type ReactElement } from 'react';
import { useNavigate } from 'react-router';
import { projectsList } from '../../shared/api/shell-endpoints';
import { useApiClient } from '../../shared/api/use-api-client';
import { ErrorMessage } from '../../shared/errors/ErrorMessage';
import { useT } from '../../shared/i18n/i18n';
import { Button, PageContainer, PageHeader, Panel } from '../../shared/ui';
import { useCan, useCurrentRole } from '../../shared/session/permission-check';
import { useAppServices } from '../app-context';
import { usePagedList } from '../paged-list';
import { projectPath } from '../paths';
import { CreateProjectForm } from './CreateProjectForm';

type Project = ContractOf<'Project'>;

export function ProjectPicker(): ReactElement {
  const t = useT();
  const client = useApiClient();
  const { bus, session } = useAppServices();
  const navigate = useNavigate();
  const role = useCurrentRole();
  const canCreate = useCan('project.create');

  // A role change gives `load` a new identity, so the list is fetched again (7.12).
  const load = useCallback(
    (cursor: string | null) =>
      client.send(projectsList, cursor === null ? {} : { query: { cursor } }),
    [client, role],
  );
  const list = usePagedList<Project>(load, (items) => {
    session.addVisibleProjects(items.map((p) => p.projectId));
  });

  const select = (project: Project): void => {
    session.addVisibleProjects([project.projectId]);
    bus.setProjectActive({ projectId: project.projectId });
    session.setActiveProject(project.projectId);
    void navigate(projectPath(project.projectId));
  };

  const { state } = list;
  return (
    <PageContainer>
      <PageHeader title={t('projects.pickerHeading')} />
      <Panel className="mb-6">
        <CreateProjectForm />
      </Panel>
      {state.status === 'loading' ? <p role="status">{t('common.loading')}</p> : null}
      {state.status === 'error' ? <ErrorMessage error={state.error} onRetry={list.reload} /> : null}
      {state.status === 'ready' ? (
        <>
          {state.items.length === 0 ? (
            <p className="text-muted">
              {t(canCreate ? 'projects.emptyAdmin' : 'projects.emptyMember')}
            </p>
          ) : (
            <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(18rem,1fr))] gap-4 p-0">
              {state.items.map((project) => (
                <li key={project.projectId}>
                  <Button
                    className="min-h-16 w-full justify-start rounded-lg border-line bg-raised px-5 py-3 text-left font-headline text-base font-semibold hover:bg-overlay"
                    onClick={() => {
                      select(project);
                    }}
                  >
                    {project.name}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {state.error === null ? null : <ErrorMessage error={state.error} />}
          {state.nextCursor === null ? null : (
            <Button className="mt-4" disabled={state.loadingMore} onClick={list.loadMore}>
              {t('common.loadMore')}
            </Button>
          )}
        </>
      ) : null}
    </PageContainer>
  );
}
