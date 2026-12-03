// Shared class string for the header controls, so the home link, the project selector, the
// language switcher and the account button share one height (36 px, inside the 56 px header row),
// one ghost style and one focus ring. Ghost: no border or fill at rest; a hairline border and the
// hover surface on hover and while a menu is open (`aria-expanded`). Transitions only run when the
// user allows motion. Callers add their own padding and gap, so no two classes set one property.
export const HEADER_GHOST =
  'inline-flex h-9 items-center rounded-md border border-transparent text-sm font-medium text-on-surface no-underline hover:border-line hover:bg-hover aria-expanded:border-line aria-expanded:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-safe:transition-colors motion-safe:duration-150';
