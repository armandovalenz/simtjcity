// Loads the project named by `:projectId` before any project child mounts (Requirement 7.4) and
// registers it as the active project and a Visible_Project (17.5).
import type { ReactElement, ReactNode } from 'react';
import { useParams } from 'react-router';
import { useAppServices } from '../app-context';
import { ProjectContextProvider } from '../guard/project-context';

export function ProjectScope(props: { readonly children?: ReactNode }): ReactElement {
  const { projectId = '' } = useParams();
  const { session, bus } = useAppServices();
  return (
    <ProjectContextProvider projectId={projectId} session={session} bus={bus}>
      {props.children}
    </ProjectContextProvider>
  );
}
