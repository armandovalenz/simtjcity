// Row updates for the Members_Page and Users_Page (Requirements 18.21, 19.21). A row changes only
// when the request succeeded; any failure returns the same array.
import type { ApiResult } from '../../shared/api/types';

export function applyRowResult<T extends { userSub: string }>(
  rows: readonly T[],
  target: string,
  result: ApiResult<T | null>,
  op: 'replace' | 'remove',
): readonly T[] {
  if (!result.ok) return rows;
  if (op === 'remove') return rows.filter((row) => row.userSub !== target);
  const next = result.data;
  if (next === null) return rows;
  return rows.map((row) => (row.userSub === target ? next : row));
}
