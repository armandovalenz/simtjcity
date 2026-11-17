// Brand mark in the header: the app name in the headline face. Text only, so there is no image
// to describe or to load.
import type { ReactElement } from 'react';

export function Brand({ label }: { readonly label: string }): ReactElement {
  return (
    <strong className="font-headline text-lg font-semibold tracking-tight text-on-surface">
      {label}
    </strong>
  );
}
