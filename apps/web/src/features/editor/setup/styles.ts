// Shared inline styles of the setup views. WCAG 2.2 target size (2.5.8, axe `target-size`) needs a
// 24 by 24 CSS pixel pointer target. `a11y/base.css` covers buttons, inputs and links; a `<summary>`
// is none of them, so it gets the same minimum here instead of editing the shared stylesheet.
import type { CSSProperties } from 'react';
export const SUMMARY_STYLE: CSSProperties = {
  display: 'inline-block',
  minHeight: 24,
  minWidth: 24,
  lineHeight: '24px',
};
