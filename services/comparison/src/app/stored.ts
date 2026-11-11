// Stored-item reads: table-only attributes are stripped, then the item is parsed with
// `parseContract`. A failure throws a fixed-message error that carries no item content.
import { parseContract, type ContractName, type ContractOf } from '@simtj/contracts';
import type { Item } from './ports.js';

/** Attributes that belong to the table, not to a contract. */
export const NON_CONTRACT_ATTRIBUTES: readonly string[] = Object.freeze([
  'PK',
  'SK',
  'GSI1PK',
  'GSI1SK',
  'MemberPK',
  'MemberSK',
  'ProjectItemsPK',
  'workerAttemptId',
]);

/** Thrown when a stored item no longer satisfies its contract (maps to a 500). */
export class StoredContractError extends Error {
  override readonly name = 'StoredContractError';
  constructor(readonly contract: string) {
    super('stored item does not match its contract');
  }
}

export function stripNonContractAttributes(item: Item): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(item).filter(([name]) => !NON_CONTRACT_ATTRIBUTES.includes(name)),
  );
}

export function fromItem<N extends ContractName>(contract: N, item: Item): ContractOf<N> {
  const parsed = parseContract(contract, stripNonContractAttributes(item));
  if (!parsed.ok) throw new StoredContractError(contract);
  return parsed.value;
}
