// List sort key (Requirement 13.1). A descending GSI1 query on `<createdAt>#<tieKey>`
// gives `createdAt` descending and, inside one `createdAt`, `comparisonId` ascending,
// because the hex nibble complement reverses the order of IDs.
import type { ComparisonId } from '../ids.js';

/** `c → 15 − c` over the hex part of the ID (the characters after `cmp-`). */
export function tieKey(comparisonId: ComparisonId): string {
  const hex = comparisonId.replace(/^cmp-/, '');
  return hex
    .split('')
    .map((ch) => (15 - Number.parseInt(ch, 16)).toString(16))
    .join('');
}

export function pointerSortKey(createdAt: string, comparisonId: ComparisonId): string {
  return `${createdAt}#${tieKey(comparisonId)}`;
}
