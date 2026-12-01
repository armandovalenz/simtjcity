// Endpoint descriptors (design "Api_Client"). A Feature_Module declares its own endpoints with
// `defineEndpoint` in its own directory, so a new route needs no shared-file PR.
import type { ContractName } from '@simtj/contracts';
import type { z } from 'zod';

export interface EndpointDef<Req, Res> {
  /** For example `projects.list`. */
  id: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** For example `/projects/{projectId}/members`. */
  path: string;
  /** ID schemas from the contracts, one per `{name}` in `path`. */
  params?: Readonly<Record<string, z.ZodString>>;
  /** Validated before send (5.8). */
  request?: ContractName;
  /** `null` for a 204, or when `responseSchema` validates the body. */
  response: ContractName | null;
  /**
   * Validates the body when the shape has no registered contract name, for example a page of
   * `Recommendation` documents (the route uses the shared page envelope). Needs `response: null`.
   */
  responseSchema?: z.ZodType<Res>;
  /** Success statuses, for example `[201, 200]`. */
  success: readonly number[];
  /** GET only; never for `/admin/**` or `/members` paths. */
  cache?: boolean;
  /** Only `members.add` and `users.add` (1.15). */
  sendsTargetEmail?: true;
  /** Phantom field that carries the request type. Never set at run time. */
  readonly __req?: Req;
  /** Phantom field that carries the response type. Never set at run time. */
  readonly __res?: Res;
}

export function defineEndpoint<Req, Res>(def: EndpointDef<Req, Res>): EndpointDef<Req, Res> {
  return Object.freeze({ ...def });
}
