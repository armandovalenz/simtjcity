// Project overview at `/projects/:projectId` (Requirements 21.1, 21.2; WS-7): name and creation
// date only. No metrics and no scenario-creation control. "Delete project" exists only for a Role
// that holds `project.delete`.
import { useState, type ReactElement } from 'react';
import { formatDateTime } from '../../shared/i18n/format';
import { useLocale, useT } from '../../shared/i18n/i18n';
import { Button, PageContainer, PageHeader, Panel } from '../../shared/ui';
import { useCan } from '../../shared/session/permission-check';
import { useProject } from '../guard/project-context';
import { DeleteProjectDialog } from './DeleteProjectDialog';

export function ProjectOverview(): ReactElement {
  const t = useT();
  const [locale] = useLocale();
  const project = useProject();
  const canDelete = useCan('project.delete');
  const [dialogOpen, setDialogOpen] = useState(false);
  return (
    <PageContainer>
      <PageHeader
        title={project.name}
        description={t('projects.createdOn', { date: formatDateTime(locale, project.createdAt) })}
      />
      {canDelete ? (
        <Panel className="max-w-xl">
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
    </PageContainer>
  );
}
