// Project overview at `/projects/:projectId` (Requirements 21.1, 21.2; WS-7): name and creation
// date only. No metrics and no scenario-creation control. "Delete project" exists only for a Role
// that holds `project.delete`.
import { useState, type ReactElement } from 'react';
import { formatDateTime } from '../../shared/i18n/format';
import { useLocale, useT } from '../../shared/i18n/i18n';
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
    <>
      <h1>{project.name}</h1>
      <p>{t('projects.createdOn', { date: formatDateTime(locale, project.createdAt) })}</p>
      {canDelete ? (
        <button
          type="button"
          onClick={() => {
            setDialogOpen(true);
          }}
        >
          {t('projects.deleteAction')}
        </button>
      ) : null}
      {canDelete && dialogOpen ? (
        <DeleteProjectDialog
          project={project}
          onClose={() => {
            setDialogOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
