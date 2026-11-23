// Shown by the Simulate 3D tab when no run is selected: running and succeeded runs of the project,
// so the user can pick one to replay or go back to the progress screen of one that is running.
import type { ReactElement } from 'react';
import { useT } from '../../shared/i18n/i18n';
import { ProjectRunsList } from './ProjectRunsList';
import { useProjectRuns } from './use-project-runs';

export function ReplayRunPicker({ projectId }: { readonly projectId: string }): ReactElement {
  const t = useT();
  const runs = useProjectRuns(projectId);
  return (
    <div className="min-h-0 overflow-auto" data-testid="replay-run-picker">
      <ProjectRunsList
        projectId={projectId}
        runs={runs}
        variant="picker"
        heading={t('projects.runsPickerHeading')}
      />
    </div>
  );
}
