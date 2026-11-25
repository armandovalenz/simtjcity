// ErrorMessage (Requirement 6.2, 6.4, 6.6): the only place an error is shown.
import { useMemo, type ReactElement } from 'react';
import type { ClientError } from '../api/types';
import { useT } from '../i18n/i18n';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { presentError } from './present-error';

const NO_PATHS: ReadonlySet<string> = new Set();

export interface ErrorMessageProps {
  error: ClientError;
  /** JSON Pointer paths of the inputs on screen; their errors are shown by `FieldErrorText`. */
  knownFieldPaths?: ReadonlySet<string>;
  onRetry?: () => void;
}

export function ErrorMessage({
  error,
  knownFieldPaths = NO_PATHS,
  onRetry,
}: ErrorMessageProps): ReactElement {
  const t = useT();
  const presented = useMemo(
    () => presentError(error.envelope, knownFieldPaths),
    [error.envelope, knownFieldPaths],
  );
  return (
    <Banner tone="danger" className="my-3">
      <p className="m-0 font-medium">{t(presented.messageKey)}</p>
      {presented.unplacedFieldErrors.length > 0 ? (
        <ul className="my-2 list-disc pl-5">
          {presented.unplacedFieldErrors.map((fe, i) => (
            <li key={`${fe.path}:${String(i)}`}>{t(fe.messageKey)}</li>
          ))}
        </ul>
      ) : null}
      <p className="m-0 mt-2 font-mono text-xs text-muted">
        {t('errors.reference', { correlationId: presented.correlationId })}
      </p>
      {presented.retry ? (
        <Button className="mt-3" onClick={onRetry}>
          {t('common.tryAgain')}
        </Button>
      ) : null}
    </Banner>
  );
}

export interface FieldErrorTextProps {
  error: ClientError;
  /** The JSON Pointer path of the input this text sits next to. */
  path: string;
  id?: string;
}

/** The errors for one input, shown next to it. Renders nothing when none match. */
export function FieldErrorText({ error, path, id }: FieldErrorTextProps): ReactElement | null {
  const t = useT();
  const presented = presentError(error.envelope, new Set([path]));
  if (presented.placedFieldErrors.length === 0) return null;
  return (
    <span id={id} className="text-xs text-danger-text">
      {presented.placedFieldErrors.map((fe, i) => (
        <span key={`${fe.path}:${String(i)}`}>{t(fe.messageKey)}</span>
      ))}
    </span>
  );
}
