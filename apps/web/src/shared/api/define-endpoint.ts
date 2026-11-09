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
  /** `null` only for a 204. */
  response: ContractName | null;
  /**
   * TODO(G-1): interim response schema for a contract that `@simtj/contracts` does not register yet
   * (`ProjectPage`, `AllowlistUserPage`). Used instead of `response` (which is then `null`) and
   * removed when the contracts PR merges.
   */
  interimResponse?: z.ZodType<Res>;
  /** Success statuses, for example `[201, 200]`. */
  success: readonly number[];
  /** GET only; never for `/admin/**` or `/members` paths. */
  cache?: boolean;
  /** Only `members.add` and `users.add` (1.15). */
  sendsTargetEmail?: true;
  /** Phantom field that carries the request type. Never set at run time. */
  readonly __req?: Req;
}

export function defineEndpoint<Req, Res>(def: EndpointDef<Req, Res>): EndpointDef<Req, Res> {
  return Object.freeze({ ...def });
}
