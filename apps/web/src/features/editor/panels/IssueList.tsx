// IssueList (Requirements 6.1 to 6.3, 7.4): one row per Validation_Issue with a severity word and an
// icon shape (so severity is never color alone), the catalog message and "Show on map".
import { BODY_TEXT, LIST, LIST_ITEM, MUTED_TEXT, PANEL_HEADING, PANEL_SECTION } from '../styles';
import type { ReactElement } from 'react';
import { useT, buttonClass } from '../../../shared';
import { useDispatch, useEditorState } from '../session/store';
import { issueText } from './issue-text';

function SeverityIcon(props: { readonly severity: 'ERROR' | 'WARNING' }): ReactElement {
  return props.severity === 'ERROR' ? (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M5 5l6 6M11 5l-6 6" stroke="currentColor" strokeWidth="2" />
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M8 2L15 14H1Z" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M8 6v4" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

export function IssueList(): ReactElement | null {
  const t = useT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const ctx = state.area?.context;
  // While a Proposal_Preview is open the list shows the merged version's checks (17.8).
  const validation = state.preview?.validation ?? state.validation;
  const issues = validation?.issues ?? [];
  if (ctx === undefined || validation === null) return null;
  return (
    <section className={PANEL_SECTION} aria-labelledby="ed-issues-h">
      <h3 className={PANEL_HEADING} id="ed-issues-h">
        {state.preview === null ? t('editor.validation.heading') : t('editor.proposal.checks')}
      </h3>
      {issues.length === 0 ? (
        <p className={BODY_TEXT}>{t('editor.validation.none')}</p>
      ) : (
        <ul className={LIST}>
          {issues.map((issue, index) => {
            const text = issueText(issue, ctx);
            return (
              <li
                className={`${LIST_ITEM} flex flex-wrap items-center gap-2`}
                key={`${issue.code}:${issue.opId ?? ''}:${issue.affectedIds.join(',')}:${String(index)}`}
              >
                <SeverityIcon severity={issue.severity} />{' '}
                <strong>
                  {issue.severity === 'ERROR'
                    ? t('editor.validation.error')
                    : t('editor.validation.warning')}
                </strong>{' '}
                <span>{t(text.key, text.params)}</span>
                {issue.affectedIds.length > 0 ? (
                  <button
                    type="button"
                    className={buttonClass()}
                    onClick={() => {
                      dispatch({ type: 'showOnMap', ids: issue.affectedIds });
                    }}
                  >
                    {t('editor.validation.showOnMap')}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {validation.truncated ? (
        <p className={MUTED_TEXT}>{t('editor.validation.truncated')}</p>
      ) : null}
    </section>
  );
}
