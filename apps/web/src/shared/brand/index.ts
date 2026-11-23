// The SimTJ City logo: one source image (a rounded square) exported at the sizes the app uses.
// Vite hashes and serves each import from `dist/assets`, so nothing lives in `public/` (WS-12).
// The favicon and apple-touch icon are linked from `index.html`.
import logo64 from './logo-64.png';
import logo192 from './logo-192.png';

/** Header and sign-in mark, drawn at 28 CSS px; 64 px covers a 2x display. */
export const LOGO_SMALL_URL: string = logo64;
/** About page mark, drawn at 96 CSS px; 192 px covers a 2x display. */
export const LOGO_LARGE_URL: string = logo192;
/** Empty alt for a logo drawn beside the visible app name, so a screen reader reads it once. */
export const DECORATIVE_ALT = '';
