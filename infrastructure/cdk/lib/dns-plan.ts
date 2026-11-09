/**
 * Pure planner for every Route 53 record SimTJ City creates across the shared
 * `forkork.com` zone. The Auth_Stack, Web_Stack, Web_Cert_Stack and (P1) the
 * Api_Stack create exactly the records this function returns and nothing else.
 *
 * `forkork.com` is shared with the Kork_App (Assumptions A-36), so the plan is
 * deliberately narrow:
 *
 *   - Three Easy DKIM `CNAME`s in the Ses_Hosted_Zone, but only on the SES
 *     domain-create path AND only when `sesHostedZoneId` is a real zone ID
 *     (not `UNSET`). The fallback email-identity path and the existing-identity
 *     path create no DNS record (Requirements 14.45, 14.47, 14.48).
 *   - Exactly one alias `A` and one alias `AAAA` for the Web_Domain_Name,
 *     targeting the Web_Distribution (Requirements 21.8, 21.9).
 *   - The single ACM DNS-validation `CNAME` marker for the web certificate; the
 *     concrete name and value come from the certificate at synth, so the plan
 *     only records that one validation record exists (Requirement 21.9).
 *   - P1: alias `A` and `AAAA` for the Api_Domain_Name when `apiDomainName` is
 *     set, and a single alias `A` for the Auth_Domain_Name when `authDomainName`
 *     is set (Requirement 21.25; Requirement 23, 24).
 *
 * It NEVER plans a TXT, SPF, `_dmarc` or MX record: those belong to the Kork_App
 * on the shared zone and must stay untouched (Requirement 14.48).
 */

import type { InfraConfig } from './config.js';

/** One Route 53 record SimTJ City creates. The discriminated union is exhaustive. */
export type PlannedRecord =
  | { type: 'CNAME'; purpose: 'DKIM'; zone: 'ses'; name: string; value: string }
  | {
      type: 'A' | 'AAAA';
      purpose: 'WEB' | 'API' | 'AUTH';
      zone: 'web';
      name: string;
      alias: 'distribution' | 'apiDomain' | 'cognitoDomain';
    }
  | { type: 'CNAME'; purpose: 'ACM_VALIDATION'; zone: 'web'; name: 'FROM_CERTIFICATE' };

/** One Easy DKIM record as surfaced by `ses.EmailIdentity#dkimRecords`. */
export interface DkimRecord {
  readonly name: string;
  readonly value: string;
}

/**
 * Plan the exact set of Route 53 records SimTJ City creates.
 *
 * Pure and deterministic: the output depends only on `cfg.ses`, `cfg.web` and
 * the optional `dkim` records. Order is stable — DKIM records first (in the
 * order supplied), then the web `A`/`AAAA` aliases, the ACM validation marker,
 * and finally the P1 API and auth records.
 *
 * @param cfg  the resolved SES mode and web/domain configuration
 * @param dkim the three Easy DKIM records from the SES domain identity; required
 *             for the DKIM `CNAME`s to be planned, ignored on every other SES path
 */
export function planDnsRecords(
  cfg: Pick<InfraConfig, 'ses' | 'web'>,
  dkim?: readonly DkimRecord[],
): PlannedRecord[] {
  const records: PlannedRecord[] = [];

  // DKIM CNAMEs: only the domain-create path with a real hosted zone ID writes
  // into the Ses_Hosted_Zone. The existing-identity and email-fallback paths
  // create no DNS record (14.47), and a domain-create path whose zone ID is
  // still UNSET emits DKIM as stack outputs only (14.44), not Route 53 records.
  const mode = cfg.ses.mode;
  if (mode.kind === 'DOMAIN_CREATE' && mode.hostedZoneId !== 'UNSET' && dkim) {
    for (const record of dkim) {
      records.push({
        type: 'CNAME',
        purpose: 'DKIM',
        zone: 'ses',
        name: record.name,
        value: record.value,
      });
    }
  }

  // Exactly one A and one AAAA alias for the Web_Domain_Name (21.8).
  records.push({
    type: 'A',
    purpose: 'WEB',
    zone: 'web',
    name: cfg.web.domainName,
    alias: 'distribution',
  });
  records.push({
    type: 'AAAA',
    purpose: 'WEB',
    zone: 'web',
    name: cfg.web.domainName,
    alias: 'distribution',
  });

  // The single ACM DNS-validation CNAME for the web certificate (21.9). Its
  // concrete name/value are resolved from the certificate at synth.
  records.push({
    type: 'CNAME',
    purpose: 'ACM_VALIDATION',
    zone: 'web',
    name: 'FROM_CERTIFICATE',
  });

  // P1: Api_Domain_Name gets both an A and an AAAA alias (Requirement 23).
  if (cfg.web.apiDomainName) {
    records.push({
      type: 'A',
      purpose: 'API',
      zone: 'web',
      name: cfg.web.apiDomainName,
      alias: 'apiDomain',
    });
    records.push({
      type: 'AAAA',
      purpose: 'API',
      zone: 'web',
      name: cfg.web.apiDomainName,
      alias: 'apiDomain',
    });
  }

  // P1: Auth_Domain_Name gets a single A alias to the Cognito distribution
  // (Requirement 24 — an A record only, no AAAA).
  if (cfg.web.authDomainName) {
    records.push({
      type: 'A',
      purpose: 'AUTH',
      zone: 'web',
      name: cfg.web.authDomainName,
      alias: 'cognitoDomain',
    });
  }

  return records;
}
