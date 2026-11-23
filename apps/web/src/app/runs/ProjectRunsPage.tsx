// Runs page at `/projects/:projectId/runs`: every run of the project, running ones included, with
// filters and "Load more". The list model is in `project-runs-model.ts`.
import type { ReactElement } from 'react';
import { useT } from '../../shared/i18n/i18n';
import { Breadcrumb } from '../../shared/ui';
import { useProject } from '../guard/project-context';
import { projectPath } from '../paths';
import { ProjectRunsList } from './ProjectRunsList';
import { useProjectRuns } from './use-project-runs';

export function ProjectRunsPage(): ReactElement {
  const t = useT();
  const project = useProject();
  const runs = useProjectRuns(project.projectId);
  return (
    <div className="mx-auto w-full max-w-7xl px-6 py-6">
      <Breadcrumb
        label={t('projects.breadcrumbLabel')}
        items={[
          { label: t('projects.pickerHeading'), to: '/projects' },
          { label: project.name, to: projectPath(project.projectId) },
          { label: t('projects.runsPageHeading') },
        ]}
      />
      <h1 className="mb-4 mt-0">{t('projects.runsPageHeading')}</h1>
      <ProjectRunsList
        projectId={project.projectId}
        runs={runs}
        variant="full"
        heading={t('projects.runsListHeading')}
      />
    </div>
  );
}
