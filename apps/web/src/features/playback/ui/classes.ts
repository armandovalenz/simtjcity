// Class strings of the 3D replay overlays. Colors, radii and shadows come from the shell tokens
// (`theme.css`): the same palette, radius and buttons as the rest of the app. The surfaces are the
// map-overlay white at 88% opacity with a light blur; text stays on the full-contrast token.
export const SURFACE =
  'rounded-lg border border-map-overlay-line bg-map-overlay/90 text-on-map-overlay shadow-overlay backdrop-blur-sm';
const ICON_BASE =
  'inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-surface text-primary transition-colors hover:bg-primary-container disabled:cursor-not-allowed disabled:opacity-60 aria-pressed:border-primary aria-pressed:bg-primary-container';
/** A square icon-only button. Its accessible name is an `aria-label`. */
export const ICON_BUTTON = ICON_BASE;
/** The primary play and pause button: larger, filled. */
export const PRIMARY_ICON_BUTTON =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-transparent bg-primary text-on-primary transition-colors hover:bg-primary-hover hover:shadow-raised';
/** A compact text button for the panels. */
export const TEXT_BUTTON =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1 text-sm font-medium text-primary transition-colors hover:bg-primary-container disabled:cursor-not-allowed disabled:opacity-60 aria-pressed:border-primary aria-pressed:bg-primary-container';
