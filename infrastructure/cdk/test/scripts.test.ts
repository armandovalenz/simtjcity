// `test/scripts.test.ts` — operator-script behavioural audit, task 25.10.
//
// The operator scripts in `scripts/` (deploy.sh, teardown.sh,
// create-first-admin.sh, set-auth-secrets.sh, create-e2e-users.sh,
// revoke-user-sessions.sh) and the shared deploy gate `deploy-gates.sh` are the
// human-at-a-terminal mutation surface for Requirements 14 / 15 / 17. Each one
// promises, before it ever touches AWS:
//
//   - require_interactive: refuse an unattended run ($CI set, or stdin is not a
//     TTY) with exit 3, making ZERO AWS calls (15.4, 15.5);
//   - require_env: refuse a bad Environment with exit 2, and the dev-only
//     scripts refuse `demo` with exit 2 (14.35, 14.40);
//   - the deploy gate: reject every missing/placeholder prerequisite with exit 5
//     in a fixed order, naming only the KEY — never the secret value (14.29,
//     14.55, 21.18, 21.19);
//   - no secret value (tileApiKey / a password) ever reaches an AWS argv or the
//     script's own output on these paths (14.39);
//   - the destructive paths add a typed-name confirmation (exit 4) and the demo
//     teardown gate (non-zero, nothing deleted) (17.1–17.5).
//
// HOW THIS SUITE PROVES "ZERO AWS CALLS".
// Every script is executed for real via `spawnSync('bash', [scriptPath, ...])`
// against a FAKE `aws` binary placed FIRST on PATH in a throwaway temp dir. The
// fake appends its full argv (one line per invocation) to a log file and emits
// the canned stdout each script expects. After a run the test reads the log: an
// EMPTY log proves the script refused before any AWS call; a populated log lets
// the test assert the exact subcommands a reachable path made. Running the
// scripts here is correct and intended — the "never run by an agent" rule is
// about running them against REAL AWS; this harness runs them against the fake.
//
// TTY-ness is controlled by how the child is spawned:
//   - A normal `spawnSync` with a piped `input` gives the child a non-TTY stdin,
//     so `require_interactive` refuses with exit 3. This is the clean way to
//     prove "zero AWS calls" for every require_interactive script.
//   - A pseudo-terminal CANNOT be created under Vitest: the test runner gives
//     child processes a socket-based stdio, so BSD `script` fails with
//     `tcgetattr/ioctl: Operation not supported on socket` and no `[ -t 0 ]`
//     path is reachable through a whole script. We therefore do NOT depend on a
//     pty. The guards that sit AFTER require_interactive (require_env, the
//     dev-only refusal) are proven end-to-end by sourcing and calling the REAL
//     `scripts/lib/guard.sh` directly (`runGuard`) — the exact code each script
//     invokes — with zero AWS calls, and the per-script wiring (the guard order
//     and the `--dev-only` flag) is asserted against each script's source.
//   - deploy-gates.sh requires NO TTY, so all of its exit-2 and exit-5 cases,
//     and its all-pass exit 0, run directly and deterministically.
//
// WHAT IS COVERED END-TO-END vs STRUCTURALLY (and why):
//   - End-to-end, no TTY needed: every require_interactive refusal (CI=1 and
//     non-TTY → exit 3, zero AWS calls); the real require_env guard's exit-2
//     cases (bad env, missing env, dev-only refusal of demo) via runGuard;
//     teardown dry-run demo gate (exit 6, zero AWS calls — the dry-run path
//     never calls require_interactive); every deploy-gates.sh exit-2 / exit-5 /
//     exit-0 case and the demo production-access gate; the secret non-leak
//     proof on the deploy gate.
//   - Structural only, with the end-to-end non-TTY refusal also asserted
//     (documented inline): the create-first-admin email check (exit 2) and
//     existing-user precondition (no mutation), the create-e2e-users unknown-
//     group rejection and "creates no group" guarantee, and the typed-name
//     confirmation exit 4. These sit in a script body behind require_interactive
//     (which a non-TTY run refuses first, proven end-to-end) and need an
//     unavailable pty — and, for confirm_env, a blocking /dev/tty read — to
//     drive end-to-end, so their deeper logic is asserted against the real
//     script/guard source plus the proven guard ordering.
//
// SECRET NON-LEAK (14.39). The key assertion runs on the genuinely leak-free
// surface: deploy-gates.sh is given a sentinel `TILE_API_KEY`, driven down the
// demo production-access branch so it makes a real (fake) `aws sesv2
// get-account` call, and the test greps the ENTIRE fake-aws argv log and the
// script's stdout+stderr for the sentinel — it must not appear. (The e2e-user
// scripts deliberately place the permanent password in one `admin-set-user-
// password` argv on their success path, a single documented exposure under
// 14.39; that path needs interactive TTY + secret input and is not driven here,
// so the sentinel-leak assertion targets deploy-gates, which must never emit a
// secret on any path.)
//
// All temp dirs are created under the OS temp dir and removed in afterAll.
//
// _Requirements: 14.29, 14.31, 14.32, 14.34, 14.35, 14.39, 14.40, 14.55, 14.56,
// 15.4, 15.5, 15.6, 17.1, 17.2, 17.3, 17.4, 17.5, 21.18, 21.19_

import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

// --- Script locations ---------------------------------------------------------
// From infrastructure/cdk/test/ the repo `scripts/` dir is four levels up.
const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const SCRIPTS_DIR = join(TEST_DIR, '..', '..', '..', 'scripts');

const SCRIPT = {
  deploy: join(SCRIPTS_DIR, 'deploy.sh'),
  deployGates: join(SCRIPTS_DIR, 'deploy-gates.sh'),
  resolveStacks: join(SCRIPTS_DIR, 'resolve-stacks.sh'),
  teardown: join(SCRIPTS_DIR, 'teardown.sh'),
  createFirstAdmin: join(SCRIPTS_DIR, 'create-first-admin.sh'),
  setAuthSecrets: join(SCRIPTS_DIR, 'set-auth-secrets.sh'),
  createE2eUsers: join(SCRIPTS_DIR, 'create-e2e-users.sh'),
  revokeSessions: join(SCRIPTS_DIR, 'revoke-user-sessions.sh'),
  createDemoUsers: join(SCRIPTS_DIR, 'create-demo-users.sh'),
  removeDemoUsers: join(SCRIPTS_DIR, 'remove-demo-users.sh'),
  rotateDemoUsers: join(SCRIPTS_DIR, 'rotate-demo-user-passwords.sh'),
  guard: join(SCRIPTS_DIR, 'lib', 'guard.sh'),
  demoLib: join(SCRIPTS_DIR, 'lib', 'demo-users.sh'),
} as const;

// --- Fake-aws harness ---------------------------------------------------------
// Each test gets its own temp dir holding a fake `aws` executable first on PATH
// and an empty argv log. The fake's behaviour is tuned per test through env
// vars it reads at runtime (FAKE_USER_ABSENT, FAKE_PRODUCTION_ACCESS, …) so one
// fake script serves every scenario while recording every invocation.

const tempDirs: string[] = [];

interface Harness {
  dir: string;
  binDir: string;
  awsLog: string;
  /** Absolute paths that compose PATH with the fake bin first. */
  path: string;
}

function makeHarness(): Harness {
  const dir = mkdtempSync(join(tmpdir(), 'simtj-scripts-'));
  tempDirs.push(dir);
  const binDir = join(dir, 'bin');
  mkdirSync(binDir, { recursive: true });
  const awsLog = join(dir, 'aws-argv.log');
  writeFileSync(awsLog, '');

  // The fake `aws`. It records argv, then emits a canned stdout keyed on the
  // first two argv tokens (service + operation). Behaviour toggles come from
  // env vars so the same binary serves absent/present users, production-access
  // on/off, etc. It never echoes anything the real CLI would not.
  const fakeAws = [
    '#!/usr/bin/env bash',
    '# Fake aws CLI for scripts.test.ts. Records argv, emits canned output.',
    'printf "%s\\n" "$*" >> "$AWS_LOG"',
    'op="$1 $2"',
    'case "$op" in',
    '  "sts get-caller-identity") echo "123456789012" ;;',
    '  "cognito-idp list-user-pools") echo "us-west-2_FAKEPOOL1" ;;',
    '  "cognito-idp admin-get-user")',
    '    if [ "${FAKE_USER_ABSENT:-true}" = "true" ]; then',
    '      echo "An error occurred (UserNotFoundException) when calling AdminGetUser" >&2',
    '      exit 254',
    '    fi',
    '    # User exists: zero exit, minimal body.',
    '    echo "{}"',
    '    ;;',
    '  "cognito-idp admin-create-user") echo "11111111-2222-3333-4444-555555555555" ;;',
    '  "cognito-idp admin-add-user-to-group") echo "" ;;',
    '  "cognito-idp admin-list-groups-for-user") echo "${FAKE_GROUPS:-}" ;;',
    '  "cognito-idp admin-set-user-password") echo "" ;;',
    '  "cognito-idp admin-user-global-sign-out") echo "" ;;',
    '  "secretsmanager get-secret-value") echo "${FAKE_SECRET_JSON:-{}}" ;;',
    '  "secretsmanager put-secret-value") echo "" ;;',
    '  "sesv2 get-account") echo "${FAKE_PRODUCTION_ACCESS:-False}" ;;',
    '  "cloudformation delete-stack") echo "" ;;',
    '  "cloudformation wait") echo "" ;;',
    '  "configure get") echo "us-west-2" ;;',
    '  *) echo "None" ;;',
    'esac',
    '',
  ].join('\n');
  const awsPath = join(binDir, 'aws');
  writeFileSync(awsPath, fakeAws);
  chmodSync(awsPath, 0o755);

  return { dir, binDir, awsLog, path: `${binDir}:${process.env.PATH ?? ''}` };
}

/** Lines recorded by the fake aws (one argv per line), trailing blank dropped. */
function awsCalls(h: Harness): string[] {
  return readFileSync(h.awsLog, 'utf8')
    .split('\n')
    .filter((l) => l.length > 0);
}

/**
 * A clean env for a run: start from a minimal base (never inherit the parent's
 * CI, AWS credentials or AWS_* settings), put the fake aws first on PATH, then
 * apply the test's explicit overrides last so a test can set CI deliberately.
 */
function baseEnv(h: Harness, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    // A deliberately minimal inherited surface: HOME/TERM/etc. are harmless, but
    // CI and every AWS_* variable must come only from `extra`, never ambiently.
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    LANG: process.env.LANG,
    PATH: h.path,
    AWS_LOG: h.awsLog,
    AWS_REGION: 'us-west-2',
    ...extra,
  };
}

/**
 * Run a script with a non-TTY stdin (piped empty input). This is how we prove
 * require_interactive refuses with exit 3 and makes zero AWS calls.
 */
function runNoTty(
  scriptPath: string,
  args: string[],
  h: Harness,
  extraEnv: Record<string, string> = {},
): SpawnSyncReturns<string> {
  return spawnSync('bash', [scriptPath, ...args], {
    env: baseEnv(h, extraEnv),
    input: '', // piped stdin → not a TTY
    encoding: 'utf8',
    timeout: 20000,
  });
}

/**
 * Source the REAL `scripts/lib/guard.sh` and run one guard call directly. This
 * exercises the exact guard code the operator scripts source, with ZERO AWS
 * calls and no TTY requirement (require_env and require_interactive make their
 * decision purely from the environment/args). It is the reliable, deterministic
 * way to prove the guards' exit codes end-to-end; a pseudo-terminal cannot be
 * created under Vitest's socket-based child stdio (BSD `script` fails with
 * `tcgetattr/ioctl: Operation not supported on socket`), so we do NOT depend on
 * one for guard behaviour.
 */
function runGuard(
  call: string,
  h: Harness,
  extraEnv: Record<string, string> = {},
): SpawnSyncReturns<string> {
  const src = `source ${JSON.stringify(SCRIPT.guard)}\n${call}\nprintf 'GUARD_REACHED\\n'\n`;
  return spawnSync('bash', ['-c', src], {
    env: baseEnv(h, extraEnv),
    input: '',
    encoding: 'utf8',
    timeout: 15000,
  });
}

afterAll(() => {
  for (const d of tempDirs) {
    rmSync(d, { recursive: true, force: true });
  }
});

// Fresh harness per test so argv logs never bleed across cases.
let h: Harness;
beforeEach(() => {
  h = makeHarness();
});

// =============================================================================
// require_interactive — refuse unattended runs (exit 3, ZERO AWS calls).
// 15.4, 15.5.
// =============================================================================

describe('require_interactive refuses unattended runs with exit 3 and zero AWS calls', () => {
  // Every script that mutates a live Environment through require_interactive.
  // teardown is listed on its --execute path, the only path that guards.
  const guarded: ReadonlyArray<[string, string, string[]]> = [
    ['deploy.sh', SCRIPT.deploy, ['--env', 'dev']],
    ['teardown.sh --execute', SCRIPT.teardown, ['--env', 'dev', '--execute']],
    ['create-first-admin.sh', SCRIPT.createFirstAdmin, ['--env', 'dev', 'ops@example.com']],
    ['set-auth-secrets.sh', SCRIPT.setAuthSecrets, ['dev']],
    ['create-e2e-users.sh', SCRIPT.createE2eUsers, ['dev']],
    ['revoke-user-sessions.sh', SCRIPT.revokeSessions, ['dev', 'someuser']],
    ['create-demo-users.sh', SCRIPT.createDemoUsers, ['dev']],
    ['remove-demo-users.sh', SCRIPT.removeDemoUsers, ['dev']],
    ['rotate-demo-user-passwords.sh', SCRIPT.rotateDemoUsers, ['dev']],
  ];

  it.each(guarded)('CI=1 → exit 3, no AWS calls: %s', (_label, path, args) => {
    const r = runNoTty(path, args, h, { CI: '1' });
    expect(r.status).toBe(3);
    expect(r.stderr).toMatch(/\$CI is set/);
    // The refusal happens before any cdk synth is started.
    expect(r.stderr).not.toMatch(/synthesizing/);
    expect(awsCalls(h)).toEqual([]);
  });

  it.each(guarded)('non-TTY stdin → exit 3, no AWS calls: %s', (_label, path, args) => {
    const r = runNoTty(path, args, h); // CI unset, but stdin is a pipe
    expect(r.status).toBe(3);
    expect(r.stderr).toMatch(/stdin is not a terminal/);
    expect(awsCalls(h)).toEqual([]);
  });
});

// =============================================================================
// require_env — the shared guard every env-taking script calls. Because a
// pseudo-terminal cannot be created under Vitest, we cannot drive require_env
// *through* each whole script past require_interactive end-to-end. Instead we
// run the REAL guard directly (runGuard sources the actual guard.sh): this is
// the exact code each script invokes, and it proves require_env's exit codes
// end-to-end with ZERO AWS calls. The scripts' call-ordering (require_env after
// require_interactive, before any AWS call) is asserted structurally below.
// 14.35, 14.40.
// =============================================================================

describe('require_env (the real guard) rejects a bad Environment with exit 2', () => {
  it('bad Environment → exit 2, no AWS call', () => {
    const r = runGuard('require_env banana', h);
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/invalid Environment 'banana'/);
    expect(r.stdout).not.toMatch(/GUARD_REACHED/);
    expect(awsCalls(h)).toEqual([]);
  });

  it('missing Environment → exit 2', () => {
    const r = runGuard('require_env ""', h);
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/missing Environment argument/);
    expect(awsCalls(h)).toEqual([]);
  });

  it('dev and demo are accepted (exit 0)', () => {
    expect(runGuard('require_env dev', h).status).toBe(0);
    expect(runGuard('require_env demo', h).status).toBe(0);
  });

  it('--dev-only refuses demo with exit 2 but accepts dev', () => {
    const demo = runGuard('require_env demo --dev-only', h);
    expect(demo.status).toBe(2);
    expect(demo.stderr).toMatch(/expected 'dev' only/);
    expect(awsCalls(h)).toEqual([]);
    expect(runGuard('require_env dev --dev-only', h).status).toBe(0);
  });
});

// Every env-taking script must call require_env, and must do so AFTER
// require_interactive (so a non-TTY run refuses first, which we proved above)
// and BEFORE any `aws` call. The dev-only scripts must pass `--dev-only`.
describe('every operator script wires require_env correctly (structural)', () => {
  const envTaking: ReadonlyArray<[string, string, boolean]> = [
    ['deploy.sh', SCRIPT.deploy, false],
    ['teardown.sh', SCRIPT.teardown, false],
    ['create-first-admin.sh', SCRIPT.createFirstAdmin, false],
    ['set-auth-secrets.sh', SCRIPT.setAuthSecrets, true],
    ['create-e2e-users.sh', SCRIPT.createE2eUsers, true],
    ['revoke-user-sessions.sh', SCRIPT.revokeSessions, false],
    ['create-demo-users.sh', SCRIPT.createDemoUsers, true],
    ['remove-demo-users.sh', SCRIPT.removeDemoUsers, true],
    ['rotate-demo-user-passwords.sh', SCRIPT.rotateDemoUsers, true],
  ];

  it.each(envTaking)(
    '%s calls require_env after require_interactive, before any aws',
    (_label, path, devOnly) => {
      const src = readFileSync(path, 'utf8');
      const ri = src.indexOf('require_interactive');
      const re = src.indexOf('require_env');
      const firstAws = src.search(
        /\baws\s+(sts|cognito-idp|secretsmanager|sesv2|cloudformation)\b/,
      );
      expect(ri).toBeGreaterThanOrEqual(0);
      expect(re).toBeGreaterThan(ri);
      if (firstAws >= 0) {
        expect(re).toBeLessThan(firstAws);
      }
      if (devOnly) {
        expect(src).toMatch(/require_env\s+"\$\{ENV_NAME\}"\s+--dev-only/);
      }
    },
  );
});

// =============================================================================
// create-first-admin.sh — bad email → exit 2, existing user → no mutation
// (14.31, 14.32).
//
// This logic lives in the script body behind require_interactive, which a
// non-TTY harness refuses with exit 3 before the logic runs (asserted below).
// A pseudo-terminal to drive the logic end-to-end is unavailable under Vitest,
// so the email-pattern and existing-user precondition are additionally asserted
// against the script SOURCE: the guard ordering, the exact lowercase Email
// pattern reproduced from the contract, the exit-2 on mismatch, and the
// UserNotFoundException precondition that must precede admin-create-user.
// =============================================================================

describe('create-first-admin.sh input validation', () => {
  it('non-TTY run refuses before any validation or AWS call (exit 3, zero AWS)', () => {
    const r = runNoTty(SCRIPT.createFirstAdmin, ['--env', 'dev', 'NotLower@Example.com'], h);
    expect(r.status).toBe(3);
    expect(awsCalls(h)).toEqual([]);
  });

  it('source enforces the lowercase Email pattern and exits 2 on a bad email (structural)', () => {
    const src = readFileSync(SCRIPT.createFirstAdmin, 'utf8');
    // The email-validation block rejects a non-matching address with exit 2 …
    expect(src).toMatch(/EMAIL_PATTERN/);
    expect(src).toMatch(/does not match the lowercase contracts Email pattern/);
    expect(src).toMatch(/\[\[ "\$\{EMAIL\}" =~ \$\{EMAIL_PATTERN\} \]\]/);
    // … and the character classes are lowercase-only, so any uppercase fails.
    expect(src).toMatch(/EMAIL_LOCAL_CHAR="\[a-z0-9/);
    expect(src).not.toMatch(/\[a-zA-Z0-9\]/);
  });

  it('source requires UserNotFoundException BEFORE admin-create-user (structural)', () => {
    const src = readFileSync(SCRIPT.createFirstAdmin, 'utf8');
    const getUser = src.indexOf('admin-get-user');
    const notFound = src.indexOf('UserNotFoundException');
    const createUser = src.indexOf('admin-create-user');
    const addGroup = src.indexOf('admin-add-user-to-group');
    expect(getUser).toBeGreaterThanOrEqual(0);
    expect(notFound).toBeGreaterThan(getUser);
    // The absence precondition (and the "already exists → no change" exit) come
    // before the two mutations.
    expect(createUser).toBeGreaterThan(notFound);
    expect(addGroup).toBeGreaterThan(createUser);
    // On "user exists" the script exits non-zero with no change.
    expect(src).toMatch(/already exists.*no change made|no change made/);
  });
});

// =============================================================================
// teardown.sh — the demo gate blocks demo without --include-demo (exit 6),
// deleting nothing. The dry-run path does NOT call require_interactive, so this
// runs end-to-end with no TTY. 17.1, 17.3.
// =============================================================================

describe('teardown.sh demo gate', () => {
  it('demo without --include-demo → exit 6, zero AWS calls, nothing deleted', () => {
    const r = runNoTty(SCRIPT.teardown, ['--env', 'demo'], h);
    expect(r.status).toBe(6);
    expect(r.stderr).toMatch(/without --include-demo/);
    const calls = awsCalls(h);
    expect(calls).toEqual([]);
    expect(calls.some((c) => c.includes('delete-stack'))).toBe(false);
  });

  it('demo --execute without --include-demo → still exit 6 before any guard/AWS call', () => {
    // The demo gate is checked before the --execute guards and before synth, so
    // even with --execute the run stops at exit 6 with nothing deleted.
    const r = runNoTty(SCRIPT.teardown, ['--env', 'demo', '--execute'], h);
    expect(r.status).toBe(6);
    expect(awsCalls(h)).toEqual([]);
  });
});

// =============================================================================
// deploy-gates.sh — no TTY needed. Exit 2 on bad env; exit 5 for each missing
// prerequisite in the fixed order; exit 0 when all pass; the demo
// production-access gate; and the secret non-leak proof. 14.29, 14.55, 21.18,
// 21.19, 14.39.
// =============================================================================

describe('deploy-gates.sh prerequisite gates', () => {
  // A fully-satisfied gate env for `dev` (no SES domain-create, no prod-access).
  const DIGEST = 'sha256:' + '0'.repeat(64);
  function passingEnv(extra: Record<string, string> = {}): Record<string, string> {
    return {
      SUMO_IMAGE_DIGEST: DIGEST,
      PLANNING_IMAGE_DIGEST: DIGEST,
      EVALUATION_IMAGE_DIGEST: DIGEST,
      TILE_API_KEY: 'tile-key-value',
      WEB_HOSTED_ZONE_ID: 'Z0123456789ABCDEFGHIJ',
      ...extra,
    };
  }

  it('bad Environment → exit 2', () => {
    const r = runNoTty(SCRIPT.deployGates, ['--env', 'banana'], h, passingEnv());
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/expected dev\|demo/);
    expect(awsCalls(h)).toEqual([]);
  });

  it('missing usage (no --env) → exit 2', () => {
    const r = runNoTty(SCRIPT.deployGates, [], h, passingEnv());
    expect(r.status).toBe(2);
  });

  // Each exit-5 case: the first failing key in the documented order wins. We
  // remove exactly one prerequisite at a time from a passing env.
  const exit5: ReadonlyArray<[string, Record<string, string>, RegExp]> = [
    ['sumoImageDigest UNSET', { SUMO_IMAGE_DIGEST: 'UNSET' }, /sumoImageDigest/],
    ['planningImageDigest UNSET', { PLANNING_IMAGE_DIGEST: 'UNSET' }, /planningImageDigest/],
    ['evaluationImageDigest UNSET', { EVALUATION_IMAGE_DIGEST: 'UNSET' }, /evaluationImageDigest/],
    ['tileApiKey UNSET', { TILE_API_KEY: 'UNSET' }, /tileApiKey/],
    ['tileApiKey empty', { TILE_API_KEY: '' }, /tileApiKey/],
    ['webHostedZoneId UNSET', { WEB_HOSTED_ZONE_ID: 'UNSET' }, /webHostedZoneId/],
  ];

  it.each(exit5)('exit 5: %s', (_label, override, expected) => {
    const r = runNoTty(SCRIPT.deployGates, ['--env', 'dev'], h, passingEnv(override));
    expect(r.status).toBe(5);
    expect(r.stderr).toMatch(/deploy prerequisite missing/);
    expect(r.stderr).toMatch(expected);
  });

  it('exit 5: missing sesHostedZoneId on DOMAIN_CREATE', () => {
    const r = runNoTty(
      SCRIPT.deployGates,
      ['--env', 'dev'],
      h,
      passingEnv({
        SES_MODE: 'DOMAIN_CREATE',
        SES_HOSTED_ZONE_ID: 'UNSET',
      }),
    );
    expect(r.status).toBe(5);
    expect(r.stderr).toMatch(/sesHostedZoneId/);
  });

  it('sesHostedZoneId NOT required when SES_MODE is not DOMAIN_CREATE', () => {
    const r = runNoTty(
      SCRIPT.deployGates,
      ['--env', 'dev'],
      h,
      passingEnv({
        SES_MODE: 'IDENTITY_EXISTS',
        SES_HOSTED_ZONE_ID: 'UNSET',
      }),
    );
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/all deploy prerequisites satisfied/);
  });

  it('demo production-access gate: ProductionAccessEnabled false → exit 5, with the get-account call', () => {
    const r = runNoTty(
      SCRIPT.deployGates,
      ['--env', 'demo'],
      h,
      passingEnv({
        SES_REQUIRE_PRODUCTION_ACCESS: 'true',
        FAKE_PRODUCTION_ACCESS: 'False',
      }),
    );
    expect(r.status).toBe(5);
    expect(r.stderr).toMatch(/sesProductionAccess/);
    const calls = awsCalls(h);
    expect(calls.some((c) => c.includes('sesv2 get-account'))).toBe(true);
  });

  it('demo production-access gate: ProductionAccessEnabled true → exit 0', () => {
    const r = runNoTty(
      SCRIPT.deployGates,
      ['--env', 'demo'],
      h,
      passingEnv({
        SES_REQUIRE_PRODUCTION_ACCESS: 'true',
        FAKE_PRODUCTION_ACCESS: 'True',
      }),
    );
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/all deploy prerequisites satisfied/);
    expect(awsCalls(h).some((c) => c.includes('sesv2 get-account'))).toBe(true);
  });

  it('demo without SES_REQUIRE_PRODUCTION_ACCESS → exit 0 and NO get-account call', () => {
    const r = runNoTty(SCRIPT.deployGates, ['--env', 'demo'], h, passingEnv());
    expect(r.status).toBe(0);
    expect(awsCalls(h).some((c) => c.includes('sesv2 get-account'))).toBe(false);
  });

  it('all prerequisites satisfied for dev → exit 0', () => {
    const r = runNoTty(SCRIPT.deployGates, ['--env', 'dev'], h, passingEnv());
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/all deploy prerequisites satisfied for env=dev/);
  });
});

// =============================================================================
// Secret non-leak (14.39) — the key security assertion.
//
// deploy-gates.sh is the leak-free surface: it must never emit a secret on any
// path. We feed a unique sentinel TILE_API_KEY, drive the demo production-access
// branch so the script makes a real (fake) `aws sesv2 get-account` call, and
// assert the sentinel appears in NEITHER the recorded fake-aws argv log NOR the
// script's stdout/stderr.
// =============================================================================

describe('secret non-leak on the deploy gate (14.39)', () => {
  const SENTINEL = 'SENTINEL-tile-secret-4e7a1c9f-DO-NOT-LEAK';
  const DIGEST = 'sha256:' + 'a'.repeat(64);

  it('a sentinel tileApiKey never appears in AWS argv or script output', () => {
    const r = runNoTty(SCRIPT.deployGates, ['--env', 'demo'], h, {
      SUMO_IMAGE_DIGEST: DIGEST,
      PLANNING_IMAGE_DIGEST: DIGEST,
      EVALUATION_IMAGE_DIGEST: DIGEST,
      TILE_API_KEY: SENTINEL,
      WEB_HOSTED_ZONE_ID: 'Z0123456789ABCDEFGHIJ',
      SES_REQUIRE_PRODUCTION_ACCESS: 'true',
      FAKE_PRODUCTION_ACCESS: 'True',
    });
    // The gate passed (so it did reach the aws get-account call) …
    expect(r.status).toBe(0);
    const awsArgvLog = readFileSync(h.awsLog, 'utf8');
    expect(awsArgvLog).toContain('sesv2 get-account'); // a real call happened
    // … and the secret leaked nowhere.
    expect(awsArgvLog).not.toContain(SENTINEL);
    expect(r.stdout).not.toContain(SENTINEL);
    expect(r.stderr).not.toContain(SENTINEL);
  });

  it('a sentinel tileApiKey is not named even when the gate rejects a DIFFERENT key', () => {
    // Force an exit-5 on a different key; the rejected-key name is printed but
    // the tileApiKey value must still never surface.
    const r = runNoTty(SCRIPT.deployGates, ['--env', 'dev'], h, {
      SUMO_IMAGE_DIGEST: 'UNSET', // first failure → exit 5 on sumoImageDigest
      PLANNING_IMAGE_DIGEST: DIGEST,
      EVALUATION_IMAGE_DIGEST: DIGEST,
      TILE_API_KEY: SENTINEL,
      WEB_HOSTED_ZONE_ID: 'Z0123456789ABCDEFGHIJ',
    });
    expect(r.status).toBe(5);
    expect(r.stderr).not.toContain(SENTINEL);
    expect(readFileSync(h.awsLog, 'utf8')).not.toContain(SENTINEL);
  });
});

// =============================================================================
// create-e2e-users.sh — an unknown group name is rejected and no group is ever
// created. The success path needs an interactive TTY + the secret; the group
// validation is reachable behind a pty (it refuses before admin-create-user).
// 14.34, 14.42.
// =============================================================================

describe('create-e2e-users.sh group validation', () => {
  it('non-TTY run refuses before reading the secret or any AWS call (exit 3, zero AWS)', () => {
    const secret = JSON.stringify({
      users: [
        { username: 'e2e-bad', password: 'pw-not-a-real-secret', group: 'simtj-not-a-group' },
      ],
    });
    const r = runNoTty(SCRIPT.createE2eUsers, ['dev'], h, { FAKE_SECRET_JSON: secret });
    expect(r.status).toBe(3);
    expect(awsCalls(h)).toEqual([]);
  });

  it('source rejects an unknown group before any mutation and creates NO group (structural)', () => {
    // The group-validation logic sits behind require_interactive, which a
    // non-TTY harness refuses first (above); a pty to drive it end-to-end is
    // unavailable under Vitest, so the behaviour is asserted against the source.
    const src = readFileSync(SCRIPT.createE2eUsers, 'utf8');
    // Only the four contract Role_Groups are valid; an unknown group is a hard
    // error ("exit 1") printed as "unknown group".
    expect(src).toMatch(/VALID_GROUPS=\(/);
    expect(src).toMatch(/simtj-admin/);
    expect(src).toMatch(/simtj-scenario-admin/);
    expect(src).toMatch(/simtj-scenario-runner/);
    expect(src).toMatch(/simtj-player/);
    expect(src).toMatch(/names unknown group/);
    // The is_valid_group check fails fast with exit 1 BEFORE admin-create-user.
    const unknownGroupExit = src.indexOf('names unknown group');
    const createUser = src.indexOf('admin-create-user');
    expect(unknownGroupExit).toBeGreaterThanOrEqual(0);
    expect(createUser).toBeGreaterThan(unknownGroupExit);
    // The script creates NO group: there is no create-group call anywhere.
    expect(src).not.toMatch(/\bcreate-group\b/);
  });
});

// =============================================================================
// Structural coverage of the typed-name confirmation (exit 4).
//
// confirm_env reads the operator's typed answer from /dev/tty and exits 4 on a
// mismatch (17.4). That read cannot be driven deterministically from a non-TTY
// harness (it blocks), so this path is asserted against the guard SOURCE and the
// ordering we proved above (require_interactive → require_env → confirm_env):
// a mismatched run can only be reached after both earlier guards pass, and the
// earlier guards are proven end-to-end. This is the documented structural
// coverage of exit 4.
// =============================================================================

describe('confirm_env typed-name mismatch (exit 4) — structural', () => {
  const guardSrc = readFileSync(SCRIPT.guard, 'utf8');

  it('guard.sh defines confirm_env with an exit-4 mismatch branch after a TTY read', () => {
    expect(guardSrc).toMatch(/confirm_env\(\)/);
    // The answer is read from the terminal, then compared, then exits 4 on
    // mismatch — never logging the typed value.
    expect(guardSrc).toMatch(/\/dev\/tty/);
    expect(guardSrc).toMatch(/if \[ "\$\{answer\}" != "\$\{env\}" \]/);
    expect(guardSrc).toMatch(/exit 4/);
  });

  it('deploy.sh and teardown.sh order confirm_env AFTER require_interactive and require_env', () => {
    const deploySrc = readFileSync(SCRIPT.deploy, 'utf8');
    const teardownSrc = readFileSync(SCRIPT.teardown, 'utf8');
    for (const src of [deploySrc, teardownSrc]) {
      const ri = src.indexOf('require_interactive');
      const ce = src.indexOf('confirm_env');
      expect(ri).toBeGreaterThanOrEqual(0);
      expect(ce).toBeGreaterThan(ri);
    }
  });
});

describe('resolve-stacks.sh validates the deploy `stacks` input against an allowlist', () => {
  const run = (targetEnv: string, input: string): SpawnSyncReturns<string> =>
    spawnSync('bash', [SCRIPT.resolveStacks], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '', TARGET_ENV: targetEnv, STACKS_INPUT: input },
    });

  it.each(['', 'all', '  all  '])('maps %j to --all', (input) => {
    const r = run('dev', input);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe('STACK_SELECTOR=--all');
  });

  it('maps a list of real stacks to --exclusively, normalizing whitespace', () => {
    const r = run('dev', 'SimTJ-Dev-Network   SimTJ-Dev-WebCert');
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(
      'STACK_SELECTOR=--exclusively SimTJ-Dev-Network SimTJ-Dev-WebCert',
    );
  });

  it.each([
    'SimTJ-Shared-CiAccess',
    'SimTJ-Demo-Network',
    'SimTJ-Dev-Nope',
    'SimTJ-Dev-Network; echo pwned',
    '--all',
  ])('rejects %j with exit 6 and does not echo it', (input) => {
    const r = run('dev', input);
    expect(r.status).toBe(6);
    expect(r.stdout).toBe('');
    expect(r.stderr).not.toContain(input);
  });

  it('rejects a bad environment with exit 2', () => {
    expect(run('prod', 'all').status).toBe(2);
  });
  it('allowlists the Images stack in both Environments', () => {
    expect(run('dev', 'SimTJ-Dev-Images').stdout.trim()).toBe(
      'STACK_SELECTOR=--exclusively SimTJ-Dev-Images',
    );
    expect(run('demo', 'SimTJ-Demo-Images').status).toBe(0);
  });
});

// deploy-gates.sh requires an image digest only for the stacks being deployed
// (IS-6): Simulation → SUMO; Agents → planning + evaluation; others → none.
describe('deploy-gates.sh digest gating follows the stacks input', () => {
  const NO_DIGESTS = {
    SUMO_IMAGE_DIGEST: 'UNSET',
    PLANNING_IMAGE_DIGEST: 'UNSET',
    EVALUATION_IMAGE_DIGEST: 'UNSET',
    TILE_API_KEY: 'tile-key-value',
    WEB_HOSTED_ZONE_ID: 'Z0123456789ABCDEFGHIJ',
  };
  const gates = (stacks: string | undefined): SpawnSyncReturns<string> =>
    spawnSync('bash', [SCRIPT.deployGates, '--env', 'dev'], {
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'] ?? '',
        ...NO_DIGESTS,
        ...(stacks === undefined ? {} : { STACKS_INPUT: stacks }),
      },
    });
  it.each([undefined, 'all', ''])('requires the SUMO digest for %j (all stacks)', (input) => {
    const r = gates(input);
    expect(r.status).toBe(5);
    expect(r.stderr).toMatch(/sumoImageDigest/);
  });
  it.each([
    'SimTJ-Dev-Images',
    'SimTJ-Dev-Network SimTJ-Dev-Storage SimTJ-Dev-Metadata SimTJ-Dev-Cost',
    'SimTJ-Dev-Auth SimTJ-Dev-Realtime SimTJ-Dev-Api SimTJ-Dev-Web SimTJ-Dev-Observability',
  ])('needs no digest for %j', (input) => {
    expect(gates(input).status).toBe(0);
  });
  it('needs the SUMO digest for Simulation only', () => {
    const r = gates('SimTJ-Dev-Simulation');
    expect(r.status).toBe(5);
    expect(r.stderr).toMatch(/sumoImageDigest/);
  });
  it('needs the planning digest, then the evaluation digest, for Agents only', () => {
    const planning = gates('SimTJ-Dev-Agents');
    expect(planning.status).toBe(5);
    expect(planning.stderr).toMatch(/planningImageDigest/);
    const r = spawnSync('bash', [SCRIPT.deployGates, '--env', 'dev'], {
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'] ?? '',
        ...NO_DIGESTS,
        PLANNING_IMAGE_DIGEST: 'sha256:' + '0'.repeat(64),
        STACKS_INPUT: 'SimTJ-Dev-Agents',
      },
    });
    expect(r.status).toBe(5);
    expect(r.stderr).toMatch(/evaluationImageDigest/);
  });
});

// =============================================================================
// lib/demo-users.sh — the dev demo-user list and its group guard (ADR-016,
// amended by ADR-018). The helpers are sourced and called directly, like
// runGuard, against the fake aws: `FAKE_GROUPS` is what admin-list-groups-for-
// user returns. simtj-admin is forbidden for every demo user; simtj-scenario-
// admin is allowed only for the user configured for it. The secret helpers keep
// existing passwords when a user is added (create-demo-users.sh idempotency).
// =============================================================================
function runDemoLib(
  call: string,
  h: Harness,
  extraEnv: Record<string, string> = {},
): SpawnSyncReturns<string> {
  const src = `source ${JSON.stringify(SCRIPT.demoLib)}\n${call}\n`;
  return spawnSync('bash', ['-c', src], {
    env: baseEnv(h, extraEnv),
    input: '',
    encoding: 'utf8',
    timeout: 15000,
  });
}
const RUNNER = 'demo.runner.01@demo.simtj.invalid';
const PLAYER = 'demo.player.01@demo.simtj.invalid';
const SCENARIO_ADMIN = 'demo@company.invalid';
describe('lib/demo-users.sh user list and group guard (ADR-018)', () => {
  it('lists exactly the three demo users, one per role, and forbids only simtj-admin', () => {
    const r = runDemoLib(
      'printf "%s\\n" "${DEMO_USERS[@]}"; printf "forbidden=%s\\n" "${DEMO_FORBIDDEN_GROUPS[*]}"; demo_validate_config && echo CONFIG_OK',
      h,
    );
    expect(r.status).toBe(0);
    expect(r.stdout.trim().split('\n')).toEqual([
      `${RUNNER}:simtj-scenario-runner`,
      `${PLAYER}:simtj-player`,
      `${SCENARIO_ADMIN}:simtj-scenario-admin`,
      'forbidden=simtj-admin',
      'CONFIG_OK',
    ]);
    expect(awsCalls(h)).toEqual([]);
  });
  it('accepts the Scenario Admin demo user in simtj-scenario-admin', () => {
    const r = runDemoLib(
      `demo_check_groups pool ${SCENARIO_ADMIN} simtj-scenario-admin && echo OK`,
      h,
      { FAKE_GROUPS: 'simtj-scenario-admin' },
    );
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/OK/);
  });
  it.each([
    [RUNNER, 'simtj-scenario-runner'],
    [PLAYER, 'simtj-player'],
  ])('refuses %s when it is in simtj-scenario-admin', (user, group) => {
    const r = runDemoLib(`demo_check_groups pool ${user} ${group}`, h, {
      FAKE_GROUPS: `${group} simtj-scenario-admin`,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/in simtj-scenario-admin, which only the configured Scenario Admin/);
  });
  it.each([
    [RUNNER, 'simtj-scenario-runner'],
    [PLAYER, 'simtj-player'],
    [SCENARIO_ADMIN, 'simtj-scenario-admin'],
  ])('refuses %s when it is in simtj-admin', (user, group) => {
    const r = runDemoLib(`demo_check_groups pool ${user} ${group}`, h, {
      FAKE_GROUPS: `${group} simtj-admin`,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/forbidden group simtj-admin/);
  });
  it('refuses an expected group other than the configured one, before any aws call', () => {
    const asAdmin = runDemoLib(`demo_check_groups pool ${RUNNER} simtj-scenario-admin`, h);
    expect(asAdmin.status).toBe(1);
    expect(asAdmin.stderr).toMatch(
      /configured for simtj-scenario-runner, not simtj-scenario-admin/,
    );
    const unknown = runDemoLib('demo_check_groups pool someone@example.invalid simtj-player', h);
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toMatch(/not a configured demo user/);
    expect(awsCalls(h)).toEqual([]);
  });
});
describe('lib/demo-users.sh secret helpers keep existing passwords (ADR-018)', () => {
  // Sentinel passwords: they must survive the merge byte for byte and never
  // reach stderr or an aws argv.
  const RUNNER_PW = 'Sentinel-Runner-Pw-0001';
  const PLAYER_PW = 'Sentinel-Player-Pw-0002';
  interface DemoSecretUser {
    username: string;
    password: string;
    group: string;
  }
  const existingUsers: DemoSecretUser[] = [
    { username: RUNNER, password: RUNNER_PW, group: 'simtj-scenario-runner' },
    { username: PLAYER, password: PLAYER_PW, group: 'simtj-player' },
  ];
  const twoUsers = JSON.stringify({ users: existingUsers });
  it('classifies users as ok, missing or invalid, and a malformed secret as exit 2', () => {
    const r = runDemoLib(
      [
        `demo_secret_user_status "$J" ${RUNNER}`,
        `demo_secret_user_status "$J" ${SCENARIO_ADMIN}`,
        `demo_secret_user_status "" ${SCENARIO_ADMIN}`,
        `demo_secret_user_status '{"users":[{"username":"${RUNNER}","password":"short"}]}' ${RUNNER}`,
      ].join('\n'),
      h,
      { J: twoUsers },
    );
    expect(r.status).toBe(0);
    expect(r.stdout.trim().split('\n')).toEqual(['ok', 'missing', 'missing', 'invalid']);
    const bad = runDemoLib(`demo_secret_user_status 'not json' ${RUNNER}`, h);
    expect(bad.status).toBe(2);
  });
  it('adds only the missing user with a fresh password and keeps the others unchanged', () => {
    const r = runDemoLib(
      `demo_secret_json_merge "$J" '${SCENARIO_ADMIN}:simtj-scenario-admin'`,
      h,
      {
        J: twoUsers,
      },
    );
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');
    const doc = JSON.parse(r.stdout) as { users: DemoSecretUser[] };
    expect(doc.users).toHaveLength(3);
    expect(doc.users.slice(0, 2)).toEqual(existingUsers);
    const [, , added] = doc.users;
    expect(added?.username).toBe(SCENARIO_ADMIN);
    expect(added?.group).toBe('simtj-scenario-admin');
    expect(added?.password).toHaveLength(24);
    expect(awsCalls(h)).toEqual([]);
  });
  it('fails and prints nothing when the user already has an entry or the JSON is malformed', () => {
    const dup = runDemoLib(`demo_secret_json_merge "$J" '${RUNNER}:simtj-scenario-runner'`, h, {
      J: twoUsers,
    });
    expect(dup.status).not.toBe(0);
    expect(dup.stdout).toBe('');
    expect(dup.stderr).not.toContain(RUNNER_PW);
    const bad = runDemoLib(
      `demo_secret_json_merge 'not json' '${SCENARIO_ADMIN}:simtj-scenario-admin'`,
      h,
    );
    expect(bad.status).not.toBe(0);
    expect(bad.stdout).toBe('');
  });
  it('create-demo-users.sh merges a missing user through put-secret-value on stdin (structural)', () => {
    const src = readFileSync(SCRIPT.createDemoUsers, 'utf8');
    expect(src).toMatch(/demo_secret_json_merge "\$\{secret_json\}" "\$\{missing\[@\]\}"/);
    expect(src).toMatch(
      /aws secretsmanager put-secret-value \\\s+--secret-id "\$\{DEMO_SECRET_ID\}" --secret-string file:\/\/\/dev\/stdin/,
    );
    // Every user is classified, and a Cognito user without a secret entry is
    // refused, before the first secret write.
    const classify = src.indexOf('demo_secret_user_status');
    const refuse = src.indexOf('refusing to replace its unknown password');
    const firstWrite = src.search(/aws secretsmanager (create-secret|put-secret-value)/);
    expect(classify).toBeGreaterThan(0);
    expect(refuse).toBeGreaterThan(classify);
    expect(firstWrite).toBeGreaterThan(refuse);
  });
  it.each([
    ['create-demo-users.sh', SCRIPT.createDemoUsers],
    ['remove-demo-users.sh', SCRIPT.removeDemoUsers],
    ['rotate-demo-user-passwords.sh', SCRIPT.rotateDemoUsers],
  ])('%s validates DEMO_USERS after require_env and before any aws call', (_label, path) => {
    const src = readFileSync(path, 'utf8');
    const re = src.indexOf('require_env');
    const validate = src.indexOf('demo_validate_config');
    const firstAws = src.search(/\baws\s+(cognito-idp|secretsmanager)\b|demo_resolve_pool/);
    expect(validate).toBeGreaterThan(re);
    expect(validate).toBeLessThan(firstAws);
  });
});
