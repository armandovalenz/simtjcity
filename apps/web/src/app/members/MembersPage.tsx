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
    <>
      <h1>{t('members.heading')}</h1>

      {state.status === 'loading' ? <p role="status">{t('common.loading')}</p> : null}
      {state.status === 'error' ? <ErrorMessage error={state.error} onRetry={list.reload} /> : null}
      {state.status === 'ready' ? (
        <>
          {state.items.length === 0 ? (
            <p>{t('members.empty')}</p>
          ) : (
            <ul>
              {state.items.map((member) => {
                const view = memberRowView(member);
                return (
                  <li key={member.userSub}>
                    <span>{view.primary}</span>
                    {view.secondary === null ? null : <span>{view.secondary}</span>}
                    <span>{t(view.roleKey)}</span>
                    <time dateTime={view.addedAt}>{formatDateTime(locale, view.addedAt)}</time>
                    <button
                      type="button"
                      aria-label={t('members.removeLabel', { name: view.primary })}
                      onClick={() => {
                        setRemoveError(null);
                        setRemoving(member);
                      }}
                    >
                      {t('common.remove')}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {state.error === null ? null : <ErrorMessage error={state.error} />}
          {state.nextCursor === null ? null : (
            <button type="button" disabled={state.loadingMore} onClick={list.loadMore}>
              {t('common.loadMore')}
            </button>
          )}
        </>
      ) : null}
      {removeError === null ? null : <ErrorMessage error={removeError} />}

      <section aria-labelledby={`${emailId}-heading`}>
        <h2 id={`${emailId}-heading`}>{t('members.addHeading')}</h2>
        {formOpen ? (
          <form onSubmit={onAdd} noValidate>
            {pickerError === null ? null : <ErrorMessage error={pickerError} />}
            <label htmlFor={pickId}>{t('members.pickLabel')}</label>
            <select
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
            </select>
            <label htmlFor={emailId}>{t('common.email')}</label>
            <input
              id={emailId}
              type="email"
              value={email}
              autoComplete="off"
              aria-invalid={addError !== null && !notAllowlisted}
              aria-describedby={addError === null ? undefined : errorId}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
            />
            {addError === null || notAllowlisted ? null : (
              <FieldErrorText error={addError} path={EMAIL_PATH} id={errorId} />
            )}
            <button type="submit" disabled={add.state.status === 'pending'}>
              {t('members.addAction')}
            </button>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEmail('');
                setPicker(null);
                add.reset();
              }}
            >
              {t('common.cancel')}
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => {
              add.reset();
              setNotice(null);
              setFormOpen(true);
            }}
          >
            {t('members.addAction')}
          </button>
        )}
        {notice === 'alreadyMember' ? <p role="status">{t('members.alreadyMember')}</p> : null}
        {notAllowlisted ? (
          <p role="alert">
            {t('members.notAllowlisted')} <Link to="/admin/users">{t('members.usersLink')}</Link>
          </p>
        ) : null}
        {addError !== null && !notAllowlisted ? (
          <ErrorMessage error={addError} knownFieldPaths={KNOWN_PATHS} />
        ) : null}
      </section>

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
    </>
  );
}
