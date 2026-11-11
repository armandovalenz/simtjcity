// Shared inline styles. No rule selects on an outcome: every outcome cell has the same class and
// style (Requirements 9.7, 11.3).
import type { CSSProperties } from 'react';

export const VISUALLY_HIDDEN: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  border: 0,
};

export const CELL_CLASS = 'comparison-cell';
