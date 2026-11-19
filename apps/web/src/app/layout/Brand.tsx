// Brand mark in the header: a small logo glyph and the app name in the headline face. The glyph
// is inline SVG and decorative, so there is no image to load and the name is the accessible text.
import type { ReactElement } from 'react';

export function Brand({ label }: { readonly label: string }): ReactElement {
  return (
    <span className="inline-flex items-center gap-2">
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 24 24"
        className="size-7 rounded-md bg-primary p-1 text-on-primary"
      >
        <path fill="currentColor" d="M4 20V9h5v11H4Zm6 0V4h5v16h-5Zm6 0v-7h4v7h-4Z" />
      </svg>
      <strong className="font-headline text-lg font-semibold tracking-tight text-on-surface">
        {label}
      </strong>
    </span>
  );
}
