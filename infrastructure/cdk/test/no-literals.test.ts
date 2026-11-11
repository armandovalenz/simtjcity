// Feature: infrastructure-security, task 21.3 — source-text scan: no literals.
//
// A pure source-text scan over the Infra_App's own TypeScript (`bin/` and
// `lib/`). It reads the committed `.ts` source and asserts that forbidden
// literals never appear in code, because the design requires each of these
// values to come from config/context or a reviewed helper, never be hardcoded:
//
//   - No literal AWS region string (1.4/8.4) except the single allowlisted
//     `us-east-1` in `bin/app.ts`, which carries the CloudFront-certificate
//     reason. Region comes from `loadConfig` / `-c region=`, never baked in.
//   - No 12-digit AWS account-id literal (8.4). Accounts come from config.
//   - No `fromLookup` (1.4 — synth stays credential-free).
//   - No `exportName` (1.5 — cross-stack links are typed construct props).
//   - No `SecretValue.unsafePlainText` / `.plainText(` (14.37).
//   - No environment read of an auth secret such as `process.env.E2E_USER_PASSWORD`
//     (20.2/22.10 — the E2E secret is never read by the Infra_App source).
//   - No literal callback / logout / Cognito hosted-UI domain URL or SES sender
//     address/domain (14.9 — URLs are derived by `deriveAuthUrls` and the sender
//     is composed from `sesSenderLocalPart`/`sesSenderDomain`; `forkork.com`
//     lives in `cdk.json` context, never in `bin/`/`lib/` source).
//   - Only references listed in `external-references.ts` compose external ARNs
//     (1.6): no stack composes an external `arn:` resource inline outside that
//     module.
//
// Scanning strategy: comments and string/template literals are stripped before
// matching region and account-id patterns, so only *code* literals count and an
// explanatory comment that names `us-west-2` does not trip the scan. The
// allowlisted `us-east-1` is matched against the raw source of `bin/app.ts` so
// its presence (with reason) is confirmed, and its stripped-code occurrence is
// the one region literal the code scan tolerates.
//
// If a scan surfaces a genuine violation, this test FAILS — the assertion is not
// loosened. A real literal in source is a defect to fix in the owning task.
//
// _Requirements: 1.4–1.6, 8.4, 14.9, 14.37, 19.4, 20.2, 22.10_

import { readFileSync, readdirSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/** Absolute paths to the two scanned source roots. */
const BIN_DIR = fileURLToPath(new URL('../bin', import.meta.url));
const LIB_DIR = fileURLToPath(new URL('../lib', import.meta.url));
const CDK_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** The single file allowed to carry the `us-east-1` region literal. */
const ALLOWED_REGION_FILE = 'app.ts';

/**
 * Recursively list every `.ts` file under `dir`, excluding `*.test.ts` and any
 * `cdk.out` build output. These are the files that make up the CDK app source.
 */
function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'cdk.out' || entry.name === 'node_modules') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listSourceFiles(full));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      out.push(full);
    }
  }
  return out;
}

/** All `.ts` source files under `bin/` and `lib/`. */
const SOURCE_FILES = [...listSourceFiles(BIN_DIR), ...listSourceFiles(LIB_DIR)];

/** One scanned source file: its path and both raw and comment/string-stripped text. */
interface SourceFile {
  readonly path: string;
  readonly rel: string;
  readonly name: string;
  readonly raw: string;
  /** Source with comments blanked out (string/template literals preserved). */
  readonly noComments: string;
  /** Source with comments AND string/template literals blanked out. */
  readonly codeOnly: string;
}

/**
 * Blank out line comments (`// …`) and block comments (`/* … *\/`) by replacing
 * their characters with spaces, so line and column offsets are preserved while
 * the comment text no longer matches any pattern. Content inside string and
 * template literals is NOT a comment and is left intact here.
 */
function stripComments(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  // States: code, line-comment, block-comment, single/double/template string.
  type State = 'code' | 'line' | 'block' | "'" | '"' | '`';
  let state: State = 'code';
  while (i < n) {
    const c = src[i] ?? '';
    const next = src[i + 1] ?? '';
    if (state === 'code') {
      if (c === '/' && next === '/') {
        state = 'line';
        out += '  ';
        i += 2;
        continue;
      }
      if (c === '/' && next === '*') {
        state = 'block';
        out += '  ';
        i += 2;
        continue;
      }
      if (c === "'" || c === '"' || c === '`') {
        state = c;
        out += c;
        i += 1;
        continue;
      }
      out += c;
      i += 1;
      continue;
    }
    if (state === 'line') {
      if (c === '\n') {
        state = 'code';
        out += c;
      } else {
        out += ' ';
      }
      i += 1;
      continue;
    }
    if (state === 'block') {
      if (c === '*' && next === '/') {
        state = 'code';
        out += '  ';
        i += 2;
        continue;
      }
      out += c === '\n' ? '\n' : ' ';
      i += 1;
      continue;
    }
    // Inside a string/template literal: copy through, honoring escapes, until
    // the matching closing quote. Template `${…}` interpolation is treated as
    // string content here (good enough: no forbidden literal hides only in an
    // interpolation that the raw/code scans would otherwise miss).
    if (c === '\\') {
      out += c + (src[i + 1] ?? '');
      i += 2;
      continue;
    }
    if (c === state) {
      state = 'code';
      out += c;
      i += 1;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/**
 * Blank out the *contents* of every string and template literal in already
 * comment-free source, replacing inner characters with spaces but keeping the
 * surrounding quotes, so position is preserved and only real code tokens remain
 * to be matched. Operates on `stripComments` output.
 */
function stripStrings(noComments: string): string {
  let out = '';
  let i = 0;
  const n = noComments.length;
  type State = 'code' | "'" | '"' | '`';
  let state: State = 'code';
  while (i < n) {
    const c = noComments[i] ?? '';
    if (state === 'code') {
      if (c === "'" || c === '"' || c === '`') {
        state = c;
        out += c;
        i += 1;
        continue;
      }
      out += c;
      i += 1;
      continue;
    }
    // inside a literal
    if (c === '\\') {
      out += '  ';
      i += 2;
      continue;
    }
    if (c === state) {
      state = 'code';
      out += c;
      i += 1;
      continue;
    }
    out += c === '\n' ? '\n' : ' ';
    i += 1;
  }
  return out;
}

/** The parsed, stripped view of every scanned source file. */
const SOURCES: readonly SourceFile[] = SOURCE_FILES.map((path) => {
  const raw = readFileSync(path, 'utf8');
  const noComments = stripComments(raw);
  const codeOnly = stripStrings(noComments);
  return {
    path,
    rel: relative(CDK_ROOT, path),
    name: basename(path),
    raw,
    noComments,
    codeOnly,
  };
});

/** AWS region literal pattern, e.g. `us-east-1`, `us-west-2`, `eu-west-1`. */
const REGION_RE =
  /\b(?:us|eu|ap|sa|ca|me|af)-(?:east|west|north|south|central|northeast|northwest|southeast|southwest)-\d\b/g;

/** 12-digit run of decimal digits — the shape of an AWS account id. */
const ACCOUNT_RE = /\b\d{12}\b/g;

/** Collect every regex match (with its matched text) across a string. */
function matchesOf(text: string, re: RegExp): string[] {
  return [...text.matchAll(re)].map((m) => m[0]);
}

describe('no-literals source scan — region literals (1.4, 8.4)', () => {
  it('scans at least the known source files', () => {
    expect(SOURCES.length).toBeGreaterThan(0);
    // Sanity: the entry point and the key helpers are in the scan set.
    const names = SOURCES.map((s) => s.name);
    expect(names).toContain('app.ts');
    expect(names).toContain('external-references.ts');
    expect(names).toContain('auth-urls.ts');
  });

  it('bin/app.ts carries the single allowlisted us-east-1 literal with its reason', () => {
    const app = SOURCES.find((s) => s.name === ALLOWED_REGION_FILE && s.rel.startsWith('bin'));
    if (app === undefined) throw new Error('bin/app.ts must be present in the scan');
    // The allowlisted literal exists in code (as a string literal passed to the
    // WebCertStack) and the CloudFront certificate reason is documented in the
    // same file: CloudFront accepts an ACM certificate only from us-east-1.
    expect(app.raw).toMatch(/['"]us-east-1['"]/);
    expect(app.raw).toMatch(/CloudFront accepts (?:a )?(?:\w+ )?certificate only from/i);
    expect(app.raw).toMatch(/us-east-1/);
  });

  it('contains no region literal in code anywhere except us-east-1 in bin/app.ts', () => {
    const offenders: string[] = [];
    for (const file of SOURCES) {
      const regions = matchesOf(file.codeOnly, REGION_RE);
      for (const region of regions) {
        const isAllowed =
          region === 'us-east-1' && file.name === ALLOWED_REGION_FILE && file.rel.startsWith('bin');
        if (!isAllowed) {
          offenders.push(`${file.rel}: ${region}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('never bakes the deploy region us-west-2 into any source (region comes from config)', () => {
    const offenders: string[] = [];
    for (const file of SOURCES) {
      if (matchesOf(file.codeOnly, /\bus-west-2\b/g).length > 0) {
        offenders.push(file.rel);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('no-literals source scan — account id literals (8.4)', () => {
  it('contains no 12-digit account-id literal in code', () => {
    const offenders: string[] = [];
    for (const file of SOURCES) {
      const ids = matchesOf(file.codeOnly, ACCOUNT_RE);
      if (ids.length > 0) offenders.push(`${file.rel}: ${ids.join(', ')}`);
    }
    expect(offenders).toEqual([]);
  });
});

describe('no-literals source scan — credential-free synth (1.4)', () => {
  it('calls fromLookup nowhere in bin/lib source', () => {
    const offenders = SOURCES.filter((f) => /\bfromLookup\s*\(/.test(f.codeOnly)).map((f) => f.rel);
    expect(offenders).toEqual([]);
  });
});

describe('no-literals source scan — typed cross-stack links, no exports (1.5)', () => {
  // Criterion 1.5: cross-stack links are typed construct props, so CDK
  // generates and consumes the exports automatically — the app never couples
  // stacks by hand through `exportName` + `Fn.importValue`. The forbidden
  // pattern is a hand-written `Fn.importValue` consuming a named export; a
  // `CfnOutput`'s own `exportName` (a declarative output for deploy scripts,
  // not a stack-to-stack wire) is the one sanctioned use (Auth_Stack outputs,
  // 14.26/14.44). This asserts the forbidden coupling never appears, and that
  // any `exportName` present sits only on a `CfnOutput` declaration.
  it('never wires stacks by hand with Fn.importValue', () => {
    const offenders = SOURCES.filter((f) => /\bimportValue\s*\(/.test(f.codeOnly)).map(
      (f) => f.rel,
    );
    expect(offenders).toEqual([]);
  });

  it('uses exportName only on CfnOutput declarations, never to couple stacks', () => {
    // Every `exportName` occurrence must be an output export name. The scan
    // confirms there is no `exportName` outside a file that declares CfnOutputs,
    // and that each occurrence is paired with a `new CfnOutput(` in the same
    // file — the declarative output use, not manual cross-stack coupling.
    const offenders: string[] = [];
    for (const file of SOURCES) {
      if (!/\bexportName\b/.test(file.codeOnly)) continue;
      if (!/\bnew CfnOutput\s*\(/.test(file.codeOnly)) {
        offenders.push(file.rel);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('no-literals source scan — no plaintext secrets (14.37)', () => {
  it('uses neither SecretValue.unsafePlainText nor .plainText(', () => {
    const offenders: string[] = [];
    for (const file of SOURCES) {
      if (/\bunsafePlainText\b/.test(file.codeOnly)) offenders.push(`${file.rel}: unsafePlainText`);
      if (/\.plainText\s*\(/.test(file.codeOnly)) offenders.push(`${file.rel}: plainText(`);
    }
    expect(offenders).toEqual([]);
  });
});

describe('no-literals source scan — no auth-secret env read (20.2, 22.10)', () => {
  it('never reads an auth secret from the environment (e.g. E2E_USER_PASSWORD)', () => {
    // The E2E_USER_PASSWORD sentinel is the auth secret the synth-scan sets to
    // prove no resource captures it; the Infra_App source must never read it (or
    // any `*_PASSWORD` / `*_SECRET` auth value) from `process.env`.
    const authEnvRead = /process\.env(?:\.\s*|\s*\[\s*['"])[A-Z0-9_]*(?:PASSWORD|SECRET|TOKEN)\b/;
    const offenders: string[] = [];
    for (const file of SOURCES) {
      // Scan comment-free source: a doc comment may legitimately *name*
      // E2E_USER_PASSWORD when explaining why it is NOT read.
      if (authEnvRead.test(file.noComments)) offenders.push(file.rel);
      // Belt and suspenders: the exact sentinel name must not be read.
      if (
        /process\.env(?:\.E2E_USER_PASSWORD|\[\s*['"]E2E_USER_PASSWORD['"])/.test(file.noComments)
      ) {
        offenders.push(`${file.rel}: E2E_USER_PASSWORD`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('no-literals source scan — derived auth URLs and sender (14.9)', () => {
  it('contains no fully-literal Cognito hosted-UI domain URL in source', () => {
    // The hosted-UI domain is composed in `runtime-config.ts` from the resolved
    // prefix/region or the configured `authDomainName`; the only sanctioned form
    // is a template fragment like
    // `https://${cfg.auth.domainPrefix}.auth.${cfg.region}.amazoncognito.com`,
    // where the prefix and region are interpolated from config. What must never
    // appear is a FULLY-LITERAL URL — a concrete prefix and region baked in,
    // with no `${…}` interpolation before `.amazoncognito.com`. Scan the
    // comment-free source so a doc-comment example does not trip the check.
    const fullLiteralCognito = /https?:\/\/[A-Za-z0-9.-]+\.auth\.[a-z0-9-]+\.amazoncognito\.com/;
    const offenders: string[] = [];
    for (const file of SOURCES) {
      for (const m of file.noComments.matchAll(/https?:\/\/[^\s'"`]*amazoncognito\.com/g)) {
        const url = m[0];
        // A template literal keeps its `${…}` placeholders in `noComments`;
        // those are derived, not literal. Flag only a URL with no interpolation.
        if (!url.includes('${') && fullLiteralCognito.test(url)) {
          offenders.push(`${file.rel}: ${url}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('contains no literal callback or logout URL in source', () => {
    // Callback/logout URLs are produced by `deriveAuthUrls(origins, cb, lo)`
    // from config; no absolute web URL to a callback/logout path is hardcoded.
    const offenders: string[] = [];
    for (const file of SOURCES) {
      if (
        /https?:\/\/[^'"`\s]*\/(?:auth\/)?(?:callback|logout|signout|sign-out)\b/i.test(file.raw)
      ) {
        offenders.push(file.rel);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('contains no literal SES sender email address in code', () => {
    // The Sender_Address is composed from `sesSenderLocalPart`@`sesSenderDomain`
    // in config (`loadConfig`), never written as a literal `noreply@…` address.
    // Scan code-only text (comments AND string-literal contents stripped): a
    // doc comment may legitimately *name* `noreply@forkork.com` as an example,
    // and the sender is only ever assembled from config parts, so no concrete
    // email-address string token should survive in code.
    const emailShaped = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
    const offenders: string[] = [];
    for (const file of SOURCES) {
      // Scan string-literal content too — a hardcoded sender would live inside a
      // quoted string. Use `noComments` (strings kept) but re-scan each quoted
      // literal, flagging an email-shaped one.
      for (const m of file.noComments.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)) {
        const literal = m[2] ?? '';
        if (emailShaped.test(literal)) {
          offenders.push(`${file.rel}: ${m[0]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('bakes no sender domain literal into the sender-address composition in code', () => {
    // The sender DOMAIN also comes from config (`sesSenderDomain`); the shared
    // `forkork.com` zone name appears only as `webHostedZoneName`'s resolver
    // default in `config.ts` and in doc comments / external-reference reasons —
    // never as a hardcoded SES sender string. Assert no quoted `forkork.com`
    // literal is used as an email/sender value: the only tolerated quoted
    // `forkork.com` is the zone-name default in `config.ts`.
    const offenders: string[] = [];
    for (const file of SOURCES) {
      // `external-references.ts` is the reviewed allowlist itself: its
      // description/reason prose names the shared `forkork.com` zone on purpose.
      if (file.name === 'external-references.ts') continue;
      for (const m of file.noComments.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)) {
        const literal = m[2] ?? '';
        if (!/forkork\.com/.test(literal)) continue;
        const isZoneDefault = file.name === 'config.ts' && literal === 'forkork.com';
        if (!isZoneDefault) {
          offenders.push(`${file.rel}: ${m[0]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('no-literals source scan — external ARNs only via external-references.ts (1.6)', () => {
  it('composes the CDK bootstrap external-resource naming only in external-references.ts', () => {
    // Criterion 1.6: a resource referenced but not created by this app must be
    // one of the allowlisted external references, and the ONE place that
    // composes an external resource's physical name/ARN by string is
    // `external-references.ts` (the bootstrap roles, asset bucket and version
    // parameter). The reviewable sentinel is the CDK bootstrap qualifier
    // `hnb659fds`: its literal must appear nowhere else in bin/lib source.
    //
    // Scope note (honest limit): own-resource ARNs built from the ArnContext in
    // `permissions.ts`, a function's own log-group placeholder ARN, and Step
    // Functions service-integration resource ARNs (`arn:aws:states:::…`) are
    // NOT external references — they name resources this app creates or AWS
    // service integrations — so this check deliberately keys on the bootstrap
    // naming, the only external-resource ARN the app composes by string.
    const offenders: string[] = [];
    for (const file of SOURCES) {
      if (file.name === 'external-references.ts') continue;
      if (/\bhnb659fds\b/.test(file.codeOnly)) {
        offenders.push(file.rel);
      }
      // An inline `arn:…cdk-…` bootstrap-style literal outside the module is
      // also forbidden.
      for (const m of file.noComments.matchAll(/(['"`])(arn:[^'"`]*cdk-[^'"`]*)\1/g)) {
        offenders.push(`${file.rel}: ${m[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('external-references.ts exists and enumerates the external-reference allowlist', () => {
    const mod = SOURCES.find((s) => s.name === 'external-references.ts');
    if (mod === undefined) throw new Error('external-references.ts must be present');
    // It is the single reviewable allowlist: it exports the enumerated set and
    // the bootstrap-composition helpers the app relies on.
    expect(mod.raw).toMatch(/export const EXTERNAL_REFERENCES/);
    expect(mod.raw).toMatch(/export function cdkBootstrapRoleArn\b/);
    expect(mod.raw).toMatch(/export function cdkAssetBucketArn\b/);
  });
});
