// ProjectContext (Requirements 7.4, 17.5; A-20): loads `projects.get` before any project child
// mounts. A 200 adds the ID to the Visible_Project set.
import type { ContractOf } from '@simtj/contracts';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useApiClient } from '../../shared/api/use-api-client';
import { projectsGet } from '../../shared/api/shell-endpoints';
import { ErrorMessage } from '../../shared/errors/ErrorMessage';
import { useT } from '../../shared/i18n/i18n';
import type { BusAdmin } from '../../shared/events/event-bus';
import type { SessionWriter } from '../../shared/session/session-store';
import type { ClientError } from '../../shared/api/types';
import { useProjectChrome } from '../layout/chrome-context';

type Project = ContractOf<'Project'>;

const ProjectContext = createContext<Project | null>(null);

/** The loaded project. Throws outside `ProjectContextProvider`. */
export function useProject(): Project {
  const project = useContext(ProjectContext);
  if (project === null) throw new Error('useProject must be used inside ProjectContextProvider');
  return project;
}

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; project: Project }
  | { kind: 'unavailable' }
  | { kind: 'error'; error: ClientError };

export interface ProjectContextProviderProps {
  projectId: string;
  session: Pick<SessionWriter, 'addVisibleProjects' | 'setActiveProject'>;
  /** Keeps `project.active` right on a deep link or reload, where the Project_Picker was skipped. */
  bus?: Pick<BusAdmin, 'setProjectActive'>;
  children?: ReactNode;
}

export function ProjectContextProvider(props: ProjectContextProviderProps): ReactElement {
  const { projectId, session, bus } = props;
  const client = useApiClient();
  const t = useT();
  const chrome = useProjectChrome();
  const setProjectName = chrome?.setProjectName;
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    setState({ kind: 'loading' });
    void client.send(projectsGet, { params: { projectId } }).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        session.addVisibleProjects([projectId]);
        session.setActiveProject(projectId);
        bus?.setProjectActive({ projectId });
        setProjectName?.(result.data.name);
        setState({ kind: 'ready', project: result.data });
        return;
      }
      const code = result.error.envelope.code;
      setState(
        code === 'NOT_FOUND' || code === 'FORBIDDEN'
          ? { kind: 'unavailable' }
          : { kind: 'error', error: result.error },
      );
    });
    return () => {
      cancelled = true;
      session.setActiveProject(null);
      bus?.setProjectActive(null);
      setProjectName?.(null);
    };
  }, [client, projectId, session, bus, setProjectName]);

  if (state.kind === 'loading') return <p role="status">{t('common.loading')}</p>;
  if (state.kind === 'unavailable') return <p role="alert">{t('projects.notAvailable')}</p>;
  if (state.kind === 'error') return <ErrorMessage error={state.error} />;
  return <ProjectContext.Provider value={state.project}>{props.children}</ProjectContext.Provider>;
}
