// "Technical details" disclosure of one step (scenario-setup-ux R2.5): the SUMO and code terms,
// IDs and counts live here, collapsed, never in the step's plain wording.
import type { ReactElement, ReactNode } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { MUTED_TEXT } from '../styles';
export function TechnicalDetails(props: { readonly children: ReactNode }): ReactElement {
  const t = useEditorT();
  return (
    <details className="min-w-0">
      <summary className="cursor-pointer text-xs text-muted">{t('editor.setup.technical')}</summary>
      <div className={`${MUTED_TEXT} mt-1 flex flex-col gap-1 break-words`}>{props.children}</div>
    </details>
  );
}
