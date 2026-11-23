// Brand mark in the header: the SimTJ City logo and the app name in the headline face. The image is
// decorative (empty alt) because the visible name next to it is the accessible text.
import type { ReactElement } from 'react';
import { DECORATIVE_ALT, LOGO_SMALL_URL } from '../../shared/brand';
export function Brand({ label }: { readonly label: string }): ReactElement {
  return (
    <span className="inline-flex items-center gap-2">
      <img
        src={LOGO_SMALL_URL}
        alt={DECORATIVE_ALT}
        width={28}
        height={28}
        className="size-7 rounded-md"
      />
      <strong className="font-headline text-lg font-semibold tracking-tight text-on-surface">
        {label}
      </strong>
    </span>
  );
}
