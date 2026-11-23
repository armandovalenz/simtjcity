// Class strings of the 3D replay overlays. Colors, radii and shadows come from the shell tokens
// (`theme.css`): the same palette, radius and buttons as the rest of the app. The surfaces are the
// map-overlay white at 88% opacity with a light blur; text stays on the full-contrast token.
import './overlay.css';
export const SURFACE =
  'rounded-lg border border-map-overlay-line bg-map-overlay/90 text-on-map-overlay shadow-overlay backdrop-blur-sm';
/**
 * Cards that float over the map (vehicle card, selection card, focus card, the ambient-people label):
 * more see-through and more blurred than SURFACE (Requirement 29.2). `simtj-map-card` is the hook for
 * the `prefers-reduced-transparency` fallback in `overlay.css`. Text stays on the full-contrast
 * token, and `text-muted` inside a card is raised to it: muted grey (#5f6368) falls below 4.5:1 once
 * 25 % of a dark map shows through, the strong token (#202124) stays above 7:1 (see classes.test.ts).
 */
export const MAP_CARD =
  'simtj-map-card rounded-lg border border-map-overlay-line bg-map-overlay/75 text-on-map-overlay shadow-overlay backdrop-blur-md [&_.text-muted]:text-on-map-overlay';
/** The background opacity of MAP_CARD as a fraction, for the contrast test. Keep equal to `/75` above. */
export const MAP_CARD_OPACITY = 0.75;
/** A compact text button for the panels. */
export const TEXT_BUTTON =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1 text-sm font-medium text-primary transition-colors hover:bg-primary-container disabled:cursor-not-allowed disabled:opacity-60 aria-pressed:border-primary aria-pressed:bg-primary-container aria-pressed:text-on-primary-container';
