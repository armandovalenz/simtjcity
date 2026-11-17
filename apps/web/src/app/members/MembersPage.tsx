// Members_Page (Requirement 18). The email being typed exists only in this component's state and in
// the request body (18.15): it never reaches the bus, a cache key, storage or a log entry.
import type { ContractOf } from '@simtj/contracts';
import {
  useCallback,
  useEffect,
  useId,
  useState,
  type SyntheticEvent,
  type ReactElement,
} from 'react';
import { Link } from 'react-router';
import { announce } from '../../shared/a11y/announce';
import { ConfirmDialog } from '../../shared/a11y/ConfirmDialog';
import {
  membersAdd,
  membersList,
  membersRemove,
  usersList,
} from '../../shared/api/shell-endpoints';
import type { ApiResult, ClientError } from '../../shared/api/types';
import { useAction } from '../../shared/api/use-action';
import { useApiClient } from '../../shared/api/use-api-client';
import { ErrorMessage, FieldErrorText } from '../../shared/errors/ErrorMessage';
import { formatDateTime } from '../../shared/i18n/format';
import { useLocale, useT } from '../../shared/i18n/i18n';
import {
  PageContainer,
  Banner,
  Button,
  PageHeader,
  Panel,
  SelectField,
  TextField,
} from '../../shared/ui';
import { applyRowResult } from '../admin/users-reducer';
import { useProject } from '../guard/project-context';
import { usePagedList } from '../paged-list';
import { eligibleMembers } from './eligible-members';
import { memberRowView } from './row-views';

type Member = ContractOf<'ProjectMemberView'>;
type AllowlistUser = ContractOf<'AllowlistUser'>;

/** The picker loads at most this many pages of each list (a hypothesis to measure, design 18.8). */
export const MAX_PICKER_PAGES = 20;

const EMAIL_PATH = '/email';
const KNOWN_PATHS: ReadonlySet<string> = new Set([EMAIL_PATH]);

interface PickerData {
  readonly users: readonly AllowlistUser[];
  readonly memberSubs: ReadonlySet<string>;
}

export function MembersPage(): ReactElement {
  const t = useT();
  const [locale] = useLocale();
  const client = useApiClient();
  const { projectId } = useProject();
  const emailId = useId();
  const pickId = useId();
  const errorId = useId();

  const load = useCallback(
    (cursor: string | null) =>
      client.send(membersList, {
        params: { projectId },
        ...(cursor === null ? {} : { query: { cursor } }),
      }),
    [client, projectId],
  );
  const list = usePagedList<Member>(load);

  const [formOpen, setFormOpen] = useState(false);
  // Bumped after a member is added, so the picker no longer offers that user.
  const [pickerVersion, setPickerVersion] = useState(0);
  const [email, setEmail] = useState('');
  const [picker, setPicker] = useState<PickerData | null>(null);
  const [pickerError, setPickerError] = useState<ClientError | null>(null);
  const [notice, setNotice] = useState<'alreadyMember' | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [removeError, setRemoveError] = useState<ClientError | null>(null);

  // All pages of users.list and members.list are loaded when the form opens (18.8).
  useEffect(() => {
    if (!formOpen) return;
    let cancelled = false;
    const isCancelled = (): boolean => cancelled;
    setPickerError(null);
    void (async () => {
      const users: AllowlistUser[] = [];
      const subs = new Set<string>();
      let cursor: string | null = null;
      for (let page = 0; page < MAX_PICKER_PAGES; page += 1) {
        const result: ApiResult<ContractOf<'AllowlistUserPage'>> = await client.send(
          usersList,
          cursor === null ? {} : { query: { cursor } },
        );
        if (isCancelled()) return;
        if (!result.ok) {
          setPickerError(result.error);
          return;
        }
        users.push(...result.data.items);
        cursor = result.data.nextCursor;
        if (cursor === null) break;
      }
      cursor = null;
      for (let page = 0; page < MAX_PICKER_PAGES; page += 1) {
        const result: ApiResult<ContractOf<'ProjectMemberListResponse'>> = await client.send(
          membersList,
          {
            params: { projectId },
            ...(cursor === null ? {} : { query: { cursor } }),
          },
        );
        if (isCancelled()) return;
        if (!result.ok) {
          setPickerError(result.error);
          return;
        }
        for (const m of result.data.items) subs.add(m.userSub);
        cursor = result.data.nextCursor;
        if (cursor === null) break;
      }
      setPicker({ users, memberSubs: subs });
    })();
    return () => {
      cancelled = true;
    };
  }, [formOpen, pickerVersion, client, projectId]);

  const add = useAction((body: { email: string }) =>
    client.send(membersAdd, { params: { projectId }, body }),
  );

  const onAdd = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setNotice(null);
    void add.run({ email }).then((result) => {
      if (!result.ok) return;
      if (result.status === 201) {
        setEmail('');
        list.reload();
        setPickerVersion((v) => v + 1);
        announce(t('members.added'));
      } else {
        setNotice('alreadyMember');
      }
    });
  };

  const onConfirmRemove = (): void => {
    const target = removing;
    if (target === null) return;
    setRemoving(null);
    setRemoveError(null);
    void client
      .send(membersRemove, { params: { projectId, userSub: target.userSub } })
      .then((result) => {
        list.update((rows) => applyRowResult(rows, target.userSub, result, 'remove'));
        if (result.ok) announce(t('members.removed'));
        else setRemoveError(result.error);
      });
  };

  const addError = add.state.status === 'error' ? add.state.error : null;
  const notAllowlisted =
    addError !== null &&
    (addError.envelope.code === 'USER_NOT_ALLOWLISTED' || addError.envelope.code === 'NOT_FOUND');
  const eligible = picker === null ? [] : eligibleMembers(picker.users, picker.memberSubs);
  const removingName = removing === null ? '' : memberRowView(removing).primary;
  const { state } = list;

  return (
    <PageContainer>
      <PageHeader title={t('members.heading')} />

      {state.status === 'loading' ? <p role="status">{t('common.loading')}</p> : null}
      {state.status === 'error' ? <ErrorMessage error={state.error} onRetry={list.reload} /> : null}
      {state.status === 'ready' ? (
        <>
          {state.items.length === 0 ? (
            <p className="text-muted">{t('members.empty')}</p>
          ) : (
            <Panel className="mb-5 p-0">
              <ul className="m-0 list-none p-0">
                {state.items.map((member) => {
                  const view = memberRowView(member);
                  return (
                    <li
                      key={member.userSub}
                      className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-3 last:border-b-0"
                    >
                      <span className="min-w-0 flex-1 font-medium">{view.primary}</span>
                      {view.secondary === null ? null : (
                        <span className="text-muted">{view.secondary}</span>
                      )}
                      <span className="text-muted">{t(view.roleKey)}</span>
                      <time dateTime={view.addedAt} className="text-muted">
                        {formatDateTime(locale, view.addedAt)}
                      </time>
                      <Button
                        aria-label={t('members.removeLabel', { name: view.primary })}
                        onClick={() => {
                          setRemoveError(null);
                          setRemoving(member);
                        }}
                      >
                        {t('common.remove')}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )}
          {state.error === null ? null : <ErrorMessage error={state.error} />}
          {state.nextCursor === null ? null : (
            <Button disabled={state.loadingMore} onClick={list.loadMore}>
              {t('common.loadMore')}
            </Button>
          )}
        </>
      ) : null}
      {removeError === null ? null : <ErrorMessage error={removeError} />}

      <Panel aria-labelledby={`${emailId}-heading`} className="mt-6">
        <h2 id={`${emailId}-heading`} className="mt-0">
          {t('members.addHeading')}
        </h2>
        {formOpen ? (
          <form onSubmit={onAdd} noValidate className="flex max-w-md flex-col gap-4">
            {pickerError === null ? null : <ErrorMessage error={pickerError} />}
            <SelectField
              label={t('members.pickLabel')}
              id={pickId}
              value=""
              onChange={(event) => {
                if (event.target.value !== '') setEmail(event.target.value);
              }}
            >
              <option value="">{t('members.pickPlaceholder')}</option>
              {eligible.map((user) => (
                <option key={user.userSub} value={user.email}>
                  {user.email}
                </option>
              ))}
            </SelectField>
            <TextField
              label={t('common.email')}
              id={emailId}
              type="email"
              value={email}
              autoComplete="off"
              aria-invalid={addError !== null && !notAllowlisted}
              aria-describedby={addError === null ? undefined : errorId}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
              error={
                addError === null || notAllowlisted ? null : (
                  <FieldErrorText error={addError} path={EMAIL_PATH} id={errorId} />
                )
              }
            />
            <div className="flex gap-2">
              <Button type="submit" variant="primary" disabled={add.state.status === 'pending'}>
                {t('members.addAction')}
              </Button>
              <Button
                onClick={() => {
                  setFormOpen(false);
                  setEmail('');
                  setPicker(null);
                  add.reset();
                }}
              >
                {t('common.cancel')}
              </Button>
            </div>
          </form>
        ) : (
          <Button
            variant="primary"
            onClick={() => {
              add.reset();
              setNotice(null);
              setFormOpen(true);
            }}
          >
            {t('members.addAction')}
          </Button>
        )}
        {notice === 'alreadyMember' ? (
          <Banner className="mt-4">{t('members.alreadyMember')}</Banner>
        ) : null}
        {notAllowlisted ? (
          <Banner tone="danger" className="mt-4">
            {t('members.notAllowlisted')} <Link to="/admin/users">{t('members.usersLink')}</Link>
          </Banner>
        ) : null}
        {addError !== null && !notAllowlisted ? (
          <ErrorMessage error={addError} knownFieldPaths={KNOWN_PATHS} />
        ) : null}
      </Panel>

      <ConfirmDialog
        open={removing !== null}
        title={t('members.removeLabel', { name: removingName })}
        body={t('members.removeConfirm', { name: removingName })}
        confirmLabel={t('common.remove')}
        onConfirm={onConfirmRemove}
        onCancel={() => {
          setRemoving(null);
        }}
      />
    </PageContainer>
  );
}
