// Users_Page (Requirement 19). Emails live only in this component's state (19.22). A row changes
// only from a successful `AllowlistUser` response, through `applyRowResult` (19.21).
import { ROLES, type ContractOf, type Role } from '@simtj/contracts';
import { useCallback, useId, useState, type SyntheticEvent, type ReactElement } from 'react';
import { announce } from '../../shared/a11y/announce';
import { ConfirmDialog } from '../../shared/a11y/ConfirmDialog';
import {
  usersAdd,
  usersChangeRole,
  usersDisable,
  usersEnable,
  usersList,
} from '../../shared/api/shell-endpoints';
import type { ApiResult, ClientError } from '../../shared/api/types';
import { useAction } from '../../shared/api/use-action';
import { useApiClient } from '../../shared/api/use-api-client';
import { useRuntimeConfig } from '../../shared/config/runtime-config';
import { ErrorMessage, FieldErrorText } from '../../shared/errors/ErrorMessage';
import { formatDateTime } from '../../shared/i18n/format';
import { useLocale, useT, type MessageKey } from '../../shared/i18n/i18n';
import {
  Banner,
  Button,
  CONTROL_CLASS,
  PageContainer,
  PageHeader,
  Panel,
  SelectField,
  TextField,
  cx,
} from '../../shared/ui';
import { usePagedList } from '../paged-list';
import { userRowView } from './row-views';
import { applyRowResult } from './users-reducer';

type AllowlistUser = ContractOf<'AllowlistUser'>;

const EMAIL_PATH = '/email';
const ROLE_PATH = '/role';
const KNOWN_PATHS: ReadonlySet<string> = new Set([EMAIL_PATH, ROLE_PATH]);

interface PendingToggle {
  readonly user: AllowlistUser;
  readonly action: 'disable' | 'enable';
}

function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export function UsersPage(): ReactElement {
  const t = useT();
  const [locale] = useLocale();
  const client = useApiClient();
  const config = useRuntimeConfig();
  const emailId = useId();
  const roleId = useId();
  const emailErrorId = useId();
  const roleErrorId = useId();

  const load = useCallback(
    (cursor: string | null) => client.send(usersList, cursor === null ? {} : { query: { cursor } }),
    [client],
  );
  const list = usePagedList<AllowlistUser>(load);

  const [email, setEmail] = useState('');
  const [role, setRole] = useState('');
  const [alreadyListed, setAlreadyListed] = useState(false);
  const [rowError, setRowError] = useState<ClientError | null>(null);
  const [toggling, setToggling] = useState<PendingToggle | null>(null);

  const add = useAction((body: { email: string; role: string }) =>
    // An empty or unknown role fails `CreateAllowlistUserRequest` in the Api_Client and sends nothing.
    client.send(usersAdd, { body: body as { email: string; role: Role } }),
  );

  const onAdd = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setAlreadyListed(false);
    void add.run({ email, role }).then((result) => {
      if (result.ok) {
        if (result.status === 201) {
          setEmail('');
          setRole('');
          list.reload();
          announce(t('users.added'));
        } else {
          setAlreadyListed(true);
        }
        return;
      }
      if (result.error.envelope.code === 'ROLE_CONFLICT') setAlreadyListed(true);
    });
  };

  const applyReplace = (
    user: AllowlistUser,
    result: ApiResult<AllowlistUser>,
    announcement: MessageKey,
  ): void => {
    list.update((rows) => applyRowResult<AllowlistUser>(rows, user.userSub, result, 'replace'));
    if (result.ok) {
      setRowError(null);
      announce(t(announcement));
    } else {
      setRowError(result.error);
    }
  };

  const onChangeRole = (user: AllowlistUser, next: string): void => {
    if (!isRole(next) || next === user.role) return;
    void client
      .send(usersChangeRole, { params: { userSub: user.userSub }, body: { role: next } })
      .then((result) => {
        applyReplace(user, result, 'users.roleChanged');
      });
  };

  const onConfirmToggle = (): void => {
    const pending = toggling;
    if (pending === null) return;
    setToggling(null);
    const endpoint = pending.action === 'disable' ? usersDisable : usersEnable;
    void client.send(endpoint, { params: { userSub: pending.user.userSub } }).then((result) => {
      applyReplace(
        pending.user,
        result,
        pending.action === 'disable' ? 'users.disabled' : 'users.enabled',
      );
    });
  };

  const addError = add.state.status === 'error' ? add.state.error : null;
  const roleConflict = addError?.envelope.code === 'ROLE_CONFLICT';
  const { state } = list;
  const togglingEmail = toggling?.user.email ?? '';

  return (
    <PageContainer>
      <PageHeader title={t('users.heading')} />

      {state.status === 'loading' ? <p role="status">{t('common.loading')}</p> : null}
      {state.status === 'error' ? <ErrorMessage error={state.error} onRetry={list.reload} /> : null}
      {state.status === 'ready' ? (
        <>
          {state.items.length > 0 ? (
            <Panel className="mb-5 overflow-x-auto p-0">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr>
                    <th
                      scope="col"
                      className="border-b border-line-strong px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted"
                    >
                      {t('users.columnEmail')}
                    </th>
                    <th
                      scope="col"
                      className="border-b border-line-strong px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted"
                    >
                      {t('users.columnRole')}
                    </th>
                    <th
                      scope="col"
                      className="border-b border-line-strong px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted"
                    >
                      {t('users.columnStatus')}
                    </th>
                    <th
                      scope="col"
                      className="border-b border-line-strong px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted"
                    >
                      {t('users.columnLastSignIn')}
                    </th>
                    <th
                      scope="col"
                      className="border-b border-line-strong px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted"
                    >
                      {t('users.changeRole')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {state.items.map((user) => {
                    const view = userRowView(user);
                    return (
                      <tr key={user.userSub}>
                        <td className="border-b border-line px-3 py-2 align-middle">
                          {view.email}
                        </td>
                        <td className="border-b border-line px-3 py-2 align-middle">
                          {t(view.roleKey)}
                        </td>
                        <td className="border-b border-line px-3 py-2 align-middle">
                          {t(view.statusKey)}
                        </td>
                        <td className="border-b border-line px-3 py-2 align-middle">
                          {view.lastSignIn === null
                            ? t('common.notAvailable')
                            : formatDateTime(locale, view.lastSignIn)}
                        </td>
                        <td className="border-b border-line px-3 py-2 align-middle">
                          <select
                            className={cx(CONTROL_CLASS, 'mr-2 inline-block w-auto')}
                            aria-label={t('users.changeRoleFor', { email: view.email })}
                            value={user.role}
                            onChange={(event) => {
                              onChangeRole(user, event.target.value);
                            }}
                          >
                            {ROLES.map((r) => (
                              <option key={r} value={r}>
                                {t(`roles.${r}` as MessageKey)}
                              </option>
                            ))}
                          </select>
                          <Button
                            aria-label={t(
                              view.action === 'disable' ? 'users.disableFor' : 'users.enableFor',
                              { email: view.email },
                            )}
                            onClick={() => {
                              setRowError(null);
                              setToggling({ user, action: view.action });
                            }}
                          >
                            {t(view.action === 'disable' ? 'common.disable' : 'common.enable')}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Panel>
          ) : null}
          {state.error === null ? null : <ErrorMessage error={state.error} />}
          {state.nextCursor === null ? null : (
            <Button disabled={state.loadingMore} onClick={list.loadMore}>
              {t('common.loadMore')}
            </Button>
          )}
        </>
      ) : null}
      {rowError === null ? null : <ErrorMessage error={rowError} />}

      <Panel aria-labelledby={`${emailId}-heading`} className="mt-6">
        <h2 id={`${emailId}-heading`} className="mt-0">
          {t('users.addHeading')}
        </h2>
        {config.emailSandbox ? <Banner className="mb-4">{t('users.sandboxNote')}</Banner> : null}
        <form onSubmit={onAdd} noValidate className="flex max-w-md flex-col gap-4">
          <TextField
            label={t('common.email')}
            id={emailId}
            type="email"
            value={email}
            autoComplete="off"
            aria-invalid={addError !== null}
            aria-describedby={addError === null ? undefined : emailErrorId}
            onChange={(event) => {
              setEmail(event.target.value);
            }}
            error={
              addError === null ? null : (
                <FieldErrorText error={addError} path={EMAIL_PATH} id={emailErrorId} />
              )
            }
          />
          <SelectField
            label={t('common.role')}
            id={roleId}
            required
            value={role}
            aria-describedby={addError === null ? undefined : roleErrorId}
            onChange={(event) => {
              setRole(event.target.value);
            }}
            error={
              addError === null ? null : (
                <FieldErrorText error={addError} path={ROLE_PATH} id={roleErrorId} />
              )
            }
          >
            <option value="">{t('users.rolePlaceholder')}</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`roles.${r}` as MessageKey)}
              </option>
            ))}
          </SelectField>
          <div>
            <Button type="submit" variant="primary" disabled={add.state.status === 'pending'}>
              {t('users.addAction')}
            </Button>
          </div>
        </form>
        {alreadyListed ? <Banner className="mt-4">{t('users.alreadyListed')}</Banner> : null}
        {addError !== null && !roleConflict ? (
          <ErrorMessage error={addError} knownFieldPaths={KNOWN_PATHS} />
        ) : null}
      </Panel>

      <ConfirmDialog
        open={toggling !== null}
        title={t(toggling?.action === 'enable' ? 'users.enableFor' : 'users.disableFor', {
          email: togglingEmail,
        })}
        body={t(toggling?.action === 'enable' ? 'users.enableConfirm' : 'users.disableConfirm', {
          email: togglingEmail,
        })}
        confirmLabel={t(toggling?.action === 'enable' ? 'common.enable' : 'common.disable')}
        onConfirm={onConfirmToggle}
        onCancel={() => {
          setToggling(null);
        }}
      />
    </PageContainer>
  );
}
