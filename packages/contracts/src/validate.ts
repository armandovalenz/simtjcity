// `parseContract` (design "Validation adapter"): the one entry point boundaries
// use to validate unknown JSON against a registered Contract. It never throws
// for bad input; it returns the parsed value or normalized `ContractIssues`.

import type { z } from 'zod';
import { toContractIssues, type ContractIssues } from './errors/adapter.js';
import { CONTRACTS, type ContractEntry, type ContractName } from './registry.js';

export type { ContractName } from './registry.js';

/** The parsed type of a registered Contract. */
export type ContractOf<N extends ContractName> = z.output<(typeof CONTRACTS)[N]['schema']>;

export type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: ContractIssues };

/**
 * Validates `input` against the Contract `name`. Zod runs with
 * `reportInput: true` so the adapter can tell missing keys apart and apply
 * `FIELD_CODE_RULES`; the input never reaches the returned issues.
 */
export function parseContract<N extends ContractName>(
  name: N,
  input: unknown,
): ParseResult<ContractOf<N>> {
  if (!Object.hasOwn(CONTRACTS, name)) throw new TypeError('unknown contract');
  const entry: ContractEntry = CONTRACTS[name];
  const result = entry.schema.safeParse(input, { reportInput: true });
  if (result.success) return { ok: true, value: result.data as ContractOf<N> };
  return { ok: false, issues: toContractIssues(result.error, { contract: name }) };
}
