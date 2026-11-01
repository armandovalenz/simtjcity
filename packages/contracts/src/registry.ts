// Contract registry (design "Contract registry"). Every Contract a boundary
// validates is registered here by name. The JSON Schema generator and the
// fixture runners walk this table, so a Contract that is not registered has no
// generated schema and no fixture coverage.

import type { z } from 'zod';
import { ErrorEnvelopeSchema } from './errors/envelope.js';
import type { SemVer } from './primitives/schema-version.js';

/**
 * `document`: stored or published, carries `schemaVersion`. `request`: API body.
 * `view`: API response. `embedded`: only appears inside another Contract.
 */
export type ContractKind = 'document' | 'request' | 'view' | 'embedded';

export interface ContractEntry {
  readonly schema: z.ZodType;
  readonly kind: ContractKind;
  /** `CURRENT_SCHEMA_VERSION[name]` for documents; `null` for every other kind. */
  readonly currentVersion: SemVer | null;
}

export const CONTRACTS = Object.freeze({
  ErrorEnvelope: Object.freeze({
    schema: ErrorEnvelopeSchema,
    kind: 'view',
    currentVersion: null,
  }),
} as const satisfies Record<string, ContractEntry>);

export type ContractName = keyof typeof CONTRACTS;

/** Registered contract names, in registration order. */
export const CONTRACT_NAMES = Object.freeze(Object.keys(CONTRACTS) as ContractName[]);
