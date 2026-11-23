// BackChip: the small floating chip over the map, "Back to {dialog}", left by a map link that was
// activated inside a dialog. Pressing it reopens that dialog on the same row; Escape or the dismiss
// button drops it. Focus moves to it when it appears so the keyboard path is one key, and it is
// announced once, politely, through its status region.
import { useEffect, useRef, type ReactElement } from 'react';
import { Button, IconButton } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { clearBackTarget, requestReopen, useBackTarget } from './dialog-bridge';

export function BackChip(): ReactElement | null {
  const t = useEditorT();
  const target = useBackTarget();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const nonce = target?.nonce ?? null;
  useEffect(() => {
    if (nonce === null) return undefined;
    buttonRef.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') clearBackTarget();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [nonce]);
  if (target === null) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="dialog-back-chip"
      className="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line-strong bg-raised px-2 py-1 shadow-md"
    >
      <Button ref={buttonRef} variant="primary" icon="chevron-left" onClick={requestReopen}>
        {t('editor.dialog.back', { name: target.label })}
      </Button>
      <IconButton
        icon="x"
        variant="secondary"
        label={t('editor.dialog.backDismiss')}
        side="top"
        onClick={clearBackTarget}
      />
    </div>
  );
}
