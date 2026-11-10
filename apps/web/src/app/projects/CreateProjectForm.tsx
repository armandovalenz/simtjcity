// Create-project form (Requirements 7.7, 7.8, 7.10, 7.11). The Api_Client validates `name` with
// `CreateProjectRequest` before sending. On an error the name stays and nothing is added.
import { useId, useState, type SyntheticEvent, type ReactElement } from 'react';
import { useNavigate } from 'react-router';
import { projectsCreate } from '../../shared/api/shell-endpoints';
import { useAction } from '../../shared/api/use-action';
import { useApiClient } from '../../shared/api/use-api-client';
import { ErrorMessage, FieldErrorText } from '../../shared/errors/ErrorMessage';
import { useT } from '../../shared/i18n/i18n';
import { useCan } from '../../shared/session/permission-check';
import { useAppServices } from '../app-context';

const NAME_PATH = '/name';
const KNOWN_PATHS: ReadonlySet<string> = new Set([NAME_PATH]);

export function CreateProjectForm(): ReactElement | null {
  const t = useT();
  const canCreate = useCan('project.create');
  const client = useApiClient();
  const { session } = useAppServices();
  const navigate = useNavigate();
  const nameId = useId();
  const errorId = useId();
  const [name, setName] = useState('');
  const action = useAction((body: { name: string }) => client.send(projectsCreate, { body }));

  if (!canCreate) return null;

  const onSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void action.run({ name }).then((result) => {
      if (!result.ok) return;
      session.addVisibleProjects([result.data.projectId]);
      void navigate(`/projects/${result.data.projectId}`);
    });
  };

  const error = action.state.status === 'error' ? action.state.error : null;
  return (
    <form onSubmit={onSubmit} noValidate>
      <label htmlFor={nameId}>{t('projects.nameLabel')}</label>
      <input
        id={nameId}
        type="text"
        value={name}
        autoComplete="off"
        aria-invalid={error !== null}
        aria-describedby={error === null ? undefined : errorId}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      {error === null ? null : <FieldErrorText error={error} path={NAME_PATH} id={errorId} />}
      <button type="submit" disabled={action.state.status === 'pending'}>
        {t('projects.createAction')}
      </button>
      {error === null ? null : <ErrorMessage error={error} knownFieldPaths={KNOWN_PATHS} />}
    </form>
  );
}
