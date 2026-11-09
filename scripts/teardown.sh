#!/usr/bin/env bash
#
# teardown.sh — remove one SimTJ City Environment's CloudFormation stacks safely
# (Requirement 17.1–17.6, Teardown_Script).
#
# This is a DESTRUCTIVE OPERATOR script. It is never run unattended and never run
# by an automation agent: it refuses a non-interactive stdin or a set `$CI`
# through `require_interactive`, and `--execute` additionally demands the
# operator type the Environment name through `confirm_env`. It must be invoked by
# a human from a terminal.
#
# Behaviour contract (design "Operator scripts", Requirement 17):
#   - DRY RUN is the DEFAULT (17.1). With no `--execute`, the script lists the
#     stacks it WOULD delete (in reverse dependency / teardown order) and every
#     resource left behind by a `RETAIN` policy, then exits 0 having deleted
#     nothing and called no mutating AWS API.
#   - `--execute` (17.2) deletes the Environment stacks in teardown order, but
#     only after `require_interactive` (exit 3 when not interactive / `$CI` set,
#     17.4) AND `confirm_env` (exit 4 on a typed-name mismatch) both pass.
#   - DEMO GATE (17.3): targeting `demo` without `--include-demo` exits non-zero
#     and deletes nothing. The gate is enforced twice — here, before anything is
#     attempted, and again inside `stack-order.mjs`, which returns an empty order
#     for demo without the opt-in.
#   - The account-scoped shared stack `SimTJ-Shared-CiAccess` is left in place
#     unless `--include-shared` is given (17.6).
#   - At the END of both the dry run and the execute path, every `RETAIN`-policy
#     resource is printed with its ARN (17.5) — the "nothing is silently
#     orphaned" report.
#
# The teardown ORDER comes from the committed planner `scripts/lib/stack-order.mjs`
# (`teardownOrderFromFile`) run over a freshly synthesized, credential-free
# `cdk.out/manifest.json`; the RETAIN report is derived by scanning the
# synthesized templates in that same `cdk.out` for `DeletionPolicy: Retain`.
#
# Exit codes (shared operator scheme; see scripts/lib/guard.sh):
#   0  success (dry run, or a completed execute)
#   2  bad Environment argument / usage error
#   3  not interactive (no TTY on stdin, or `$CI` set) — only reachable on --execute
#   4  typed-name confirmation mismatch — only reachable on --execute
#   6  the demo gate blocked the run (demo without --include-demo), or synth /
#      order planning failed; nothing was deleted
#
# Conventions: `set -euo pipefail`, every expansion quoted, all diagnostics to
# stderr, no secret ever echoed.

set -euo pipefail

# --- Locate the script and its library, independent of the caller's CWD -------
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" >/dev/null 2>&1 && pwd)"
readonly SCRIPT_DIR
readonly STACK_ORDER_MJS="${SCRIPT_DIR}/lib/stack-order.mjs"

# shellcheck source=scripts/lib/guard.sh
source "${SCRIPT_DIR}/lib/guard.sh"

# --- Diagnostics (stderr only) ------------------------------------------------
log() { printf 'teardown: %s\n' "$*" >&2; }
die() {
  # die <exit-code> <message...>
  local code="$1"
  shift
  log "$*"
  exit "${code}"
}

usage() {
  cat >&2 <<'EOF'
usage: teardown.sh --env <dev|demo> [--execute] [--include-demo] [--include-shared]

  --env <dev|demo>   target Environment (required)
  --execute          actually delete the stacks; WITHOUT this flag the script is
                     a DRY RUN that lists stacks + retained resources and exits 0
  --include-demo     required to touch the demo Environment at all (17.3)
  --include-shared   also tear down SimTJ-Shared-CiAccess (17.6)

Default is a DRY RUN: nothing is deleted and no mutating AWS call is made.
`--execute` requires an interactive terminal and typing the Environment name.
EOF
}

# --- Parse flags --------------------------------------------------------------
ENV_NAME=""
EXECUTE="false"
INCLUDE_DEMO="false"
INCLUDE_SHARED="false"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --env)
      [ "$#" -ge 2 ] || { usage; die 2 "--env requires a value (dev|demo)"; }
      ENV_NAME="$2"
      shift 2
      ;;
    --env=*)
      ENV_NAME="${1#--env=}"
      shift
      ;;
    --execute)
      EXECUTE="true"
      shift
      ;;
    --include-demo)
      INCLUDE_DEMO="true"
      shift
      ;;
    --include-shared)
      INCLUDE_SHARED="true"
      shift
      ;;
    -h | --help)
      usage
      exit 2
      ;;
    *)
      usage
      die 2 "unknown argument '$1'"
      ;;
  esac
done

# Validate the Environment (exit 2 on anything but dev|demo). Both are accepted;
# the demo-specific opt-in is a separate gate below.
require_env "${ENV_NAME}"
readonly ENV_NAME EXECUTE INCLUDE_DEMO INCLUDE_SHARED

# Region for the credential-free synth + any aws call. Read from the environment,
# never hardcoded (tech.md): us-west-2 is the target but the operator's env wins.
REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-}}"
if [ -z "${REGION}" ]; then
  REGION="$(aws configure get region 2>/dev/null || true)"
fi
readonly REGION

# --- DEMO GATE (17.3) ---------------------------------------------------------
# Enforced here BEFORE any synth or AWS call: demo without --include-demo exits
# non-zero and deletes nothing. The planner enforces the same gate independently.
if [ "${ENV_NAME}" = "demo" ] && [ "${INCLUDE_DEMO}" != "true" ]; then
  die 6 "refusing to touch the 'demo' Environment without --include-demo (17.3). Nothing was deleted."
fi

# --- Interactivity guard (17.4) -----------------------------------------------
# On --execute, refuse an unattended run (exit 3) BEFORE any synth, tooling probe
# or AWS call. The typed-name confirm_env still runs later, after planning.
if [ "${EXECUTE}" = "true" ]; then
  require_interactive
fi

# --- Tooling present? ---------------------------------------------------------
command -v node >/dev/null 2>&1 || die 6 "node is required to compute the teardown order; not found on PATH."
command -v pnpm >/dev/null 2>&1 || die 6 "pnpm is required to synthesize the app; not found on PATH."
[ -f "${STACK_ORDER_MJS}" ] || die 6 "missing planner library: ${STACK_ORDER_MJS}"

# --- Synthesize the app, credential-free, into a temp cdk.out -----------------
# The teardown needs the cloud-assembly manifest to know the stack order and the
# templates to find RETAIN resources. Synth needs no AWS credentials (bin/app.ts
# "credential-free synth"): the account may stay unresolved and no AZ lookup runs.
CDK_OUT=""
# shellcheck disable=SC2329  # invoked indirectly via the EXIT/INT/TERM trap below
cleanup() {
  if [ -n "${CDK_OUT}" ] && [ -d "${CDK_OUT}" ]; then
    rm -rf -- "${CDK_OUT}"
  fi
}
trap cleanup EXIT INT TERM

CDK_OUT="$(mktemp -d "${TMPDIR:-/tmp}/simtj-teardown.XXXXXX")"
readonly MANIFEST="${CDK_OUT}/manifest.json"

# Region arguments as an array, so the empty case contributes no argument and we
# never rely on unquoted word-splitting.
REGION_ARGS=()
if [ -n "${REGION}" ]; then
  REGION_ARGS=(--region "${REGION}")
fi
readonly REGION_ARGS

log "synthesizing ${ENV_NAME} (credential-free) to plan the teardown…"
synth_args=(--filter infrastructure synth -c "env=${ENV_NAME}" --output "${CDK_OUT}")
if [ -n "${REGION}" ]; then
  synth_args+=(-c "region=${REGION}")
fi
# Quiet the assembly on stdout; keep this a planning step, not deploy output.
if ! pnpm "${synth_args[@]}" >/dev/null; then
  die 6 "cdk synth failed for env=${ENV_NAME}; cannot plan the teardown. Nothing was deleted."
fi
[ -f "${MANIFEST}" ] || die 6 "synth produced no manifest at ${MANIFEST}; cannot plan the teardown."

# --- Compute the teardown order via the committed planner ---------------------
# `teardownOrderFromFile` returns the physical stack names in reverse dependency
# order and re-enforces the demo gate (empty array for demo without includeDemo)
# and the shared-stack opt-in (17.6). One stack name per line.
order_output=""
if ! order_output="$(
  # shellcheck disable=SC2016  # single-quoted Node source: shell must NOT expand it
  node --input-type=module -e '
    // With `node -e`, user args begin at process.argv[1] (no script path slot).
    const [plannerPath, manifestPath, env, includeDemo, includeShared] = process.argv.slice(1);
    const { teardownOrderFromFile } = await import(new URL(`file://${plannerPath}`).href);
    const order = teardownOrderFromFile(manifestPath, {
      env,
      includeDemo: includeDemo === "true",
      includeShared: includeShared === "true",
    });
    process.stdout.write(order.join("\n"));
  ' "${STACK_ORDER_MJS}" "${MANIFEST}" "${ENV_NAME}" "${INCLUDE_DEMO}" "${INCLUDE_SHARED}" 2>/dev/null
)"; then
  die 6 "could not compute the teardown order from ${MANIFEST}. Nothing was deleted."
fi

# Split the newline-separated order into an array (skip blank lines).
STACKS=()
while IFS= read -r line; do
  [ -n "${line}" ] && STACKS+=("${line}")
done <<EOF
${order_output}
EOF
readonly STACKS

# --- RETAIN report (17.5) -----------------------------------------------------
# Scan the synthesized templates for resources whose DeletionPolicy is Retain and
# print each as: <StackName> <LogicalId> <ResourceType> <best-effort ARN>. The
# physical name in a template is frequently a token (Ref AWS::AccountId, etc.), so
# we resolve AWS::AccountId / AWS::Region / AWS::Partition from the environment
# when available and otherwise leave an explicit `<unresolved:…>` marker — never a
# fabricated ARN. This function only READS templates; it deletes nothing.
print_retained_report() {
  local account
  account="$(aws sts get-caller-identity --query Account --output text 2>/dev/null || true)"
  [ "${account}" = "None" ] && account=""

  printf '\n=== Retained resources (RETAIN policy — survive teardown) [17.5] ===\n' >&2

  local report
  # shellcheck disable=SC2016  # single-quoted Node source: shell must NOT expand it
  if ! report="$(
    SIMTJ_ACCOUNT="${account}" SIMTJ_REGION="${REGION}" \
    node --input-type=module -e '
      import { readFileSync, readdirSync } from "node:fs";
      import { join } from "node:path";

      // With `node -e`, the first user arg is process.argv[1].
      const cdkOut = process.argv[1];
      const account = process.env.SIMTJ_ACCOUNT || "";
      const region = process.env.SIMTJ_REGION || "";
      const partition = region.startsWith("cn-")
        ? "aws-cn"
        : region.startsWith("us-gov-")
          ? "aws-us-gov"
          : "aws";

      // Resolve a template value to a plain string where it is statically
      // knowable: a literal, a pseudo-parameter Ref (account/region/partition),
      // or an Fn::Join of such parts. Anything else -> null (unresolved).
      const resolve = (v) => {
        if (typeof v === "string") return v;
        if (v == null || typeof v !== "object") return null;
        if ("Ref" in v) {
          switch (v.Ref) {
            case "AWS::AccountId": return account || null;
            case "AWS::Region": return region || null;
            case "AWS::Partition": return partition;
            default: return null;
          }
        }
        if ("Fn::Join" in v) {
          const [sep, parts] = v["Fn::Join"];
          if (!Array.isArray(parts)) return null;
          const out = [];
          for (const p of parts) {
            const r = resolve(p);
            if (r == null) return null;
            out.push(r);
          }
          return out.join(typeof sep === "string" ? sep : "");
        }
        return null;
      };

      // Best-effort ARN for the retained resource types this app uses. Returns a
      // string ARN, or an "<unresolved:...>" marker when the physical name is a
      // non-pseudo token we will not fabricate.
      const arnFor = (type, props, logicalId, stackName) => {
        const base = (service, resourcePart) =>
          `arn:${partition}:${service}:${region || "<region>"}:${account || "<account>"}:${resourcePart}`;
        switch (type) {
          case "AWS::S3::Bucket": {
            const name = resolve(props.BucketName);
            return name == null
              ? `<unresolved:bucket:${logicalId}>`
              : `arn:${partition}:s3:::${name}`;
          }
          case "AWS::DynamoDB::Table":
          case "AWS::DynamoDB::GlobalTable": {
            const name = resolve(props.TableName);
            return name == null
              ? `<unresolved:table:${logicalId}>`
              : base("dynamodb", `table/${name}`);
          }
          case "AWS::Logs::LogGroup": {
            const name = resolve(props.LogGroupName);
            return name == null
              ? `<unresolved:log-group:${logicalId}>`
              : base("logs", `log-group:${name}:*`);
          }
          case "AWS::ECR::Repository": {
            const name = resolve(props.RepositoryName);
            return name == null
              ? `<unresolved:repository:${logicalId}>`
              : base("ecr", `repository/${name}`);
          }
          case "AWS::Cognito::UserPool":
            // The user-pool id is only known after deploy; name it by stack.
            return `<unresolved:userpool:${stackName}/${logicalId}>`;
          case "AWS::SecretsManager::Secret": {
            const name = resolve(props.Name);
            return name == null
              ? `<unresolved:secret:${logicalId}>`
              : base("secretsmanager", `secret:${name}`);
          }
          default:
            return `<unresolved:${type}:${logicalId}>`;
        }
      };

      const rows = [];
      for (const file of readdirSync(cdkOut)) {
        if (!file.endsWith(".template.json")) continue;
        const stackName = file.slice(0, -".template.json".length);
        let tpl;
        try {
          tpl = JSON.parse(readFileSync(join(cdkOut, file), "utf8"));
        } catch {
          continue;
        }
        const resources = tpl.Resources || {};
        for (const [logicalId, res] of Object.entries(resources)) {
          if (!res || res.DeletionPolicy !== "Retain") continue;
          const type = res.Type || "<unknown>";
          const arn = arnFor(type, res.Properties || {}, logicalId, stackName);
          rows.push({ stackName, logicalId, type, arn });
        }
      }
      rows.sort((a, b) =>
        a.stackName === b.stackName
          ? a.logicalId.localeCompare(b.logicalId)
          : a.stackName.localeCompare(b.stackName),
      );
      for (const r of rows) {
        process.stdout.write(`${r.stackName}\t${r.logicalId}\t${r.type}\t${r.arn}\n`);
      }
      if (rows.length === 0) process.stdout.write("");
    ' "${CDK_OUT}" 2>/dev/null
  )"; then
    log "WARNING: could not scan templates for RETAIN resources."
    return 0
  fi

  if [ -z "${report}" ]; then
    printf '  (none)\n' >&2
  else
    printf '%s\n' "${report}" | while IFS=$'\t' read -r stack lid rtype arn; do
      [ -n "${stack}" ] || continue
      printf '  RETAIN  %-26s %-34s %-28s %s\n' "${stack}" "${lid}" "${rtype}" "${arn}" >&2
    done
  fi
  printf '  (ARNs shown as <unresolved:...> depend on post-deploy physical ids; the logical id + stack identify them.)\n' >&2
}

# --- Report the plan ----------------------------------------------------------
printf '\n=== Teardown plan: env=%s ===\n' "${ENV_NAME}" >&2
printf '  include-demo:   %s\n' "${INCLUDE_DEMO}" >&2
printf '  include-shared: %s\n' "${INCLUDE_SHARED}" >&2
printf '  region:         %s\n' "${REGION:-(unset)}" >&2

if [ "${#STACKS[@]}" -eq 0 ]; then
  log "no stacks selected for teardown (nothing matched the target set)."
  print_retained_report
  if [ "${EXECUTE}" = "true" ]; then
    die 6 "--execute requested but no stacks were selected; nothing to delete."
  fi
  log "DRY RUN complete. Nothing was deleted."
  exit 0
fi

printf '\nStacks to delete, in teardown order (dependents first):\n' >&2
idx=1
for s in "${STACKS[@]}"; do
  printf '  %2d. %s\n' "${idx}" "${s}" >&2
  idx=$((idx + 1))
done

# --- DRY RUN (default, 17.1) --------------------------------------------------
if [ "${EXECUTE}" != "true" ]; then
  print_retained_report
  printf '\n' >&2
  log "DRY RUN (no --execute): nothing was deleted. Re-run with --execute to delete the stacks above."
  exit 0
fi

# --- EXECUTE path (17.2, 17.4) ------------------------------------------------
# Interactivity (exit 3) was already enforced up front, before synth. Here the
# typed-name confirmation (reads the TTY, resolves the account via STS) runs
# before a single stack is touched; a mismatch exits 4 from the sourced library.
confirm_env "${ENV_NAME}"

log "deleting ${#STACKS[@]} stack(s) for env=${ENV_NAME} in teardown order…"
for s in "${STACKS[@]}"; do
  log "deleting stack: ${s}"
  if ! aws cloudformation delete-stack --stack-name "${s}" ${REGION_ARGS[@]+"${REGION_ARGS[@]}"}; then
    die 6 "failed to issue delete-stack for '${s}'. Stopping; remaining stacks were not touched."
  fi
  log "waiting for ${s} to finish deleting…"
  if ! aws cloudformation wait stack-delete-complete --stack-name "${s}" ${REGION_ARGS[@]+"${REGION_ARGS[@]}"}; then
    die 6 "stack '${s}' did not reach DELETE_COMPLETE. Stopping; remaining stacks were not touched."
  fi
  log "deleted: ${s}"
done

# Final RETAIN report (17.5): the stateful resources that survived teardown.
print_retained_report
printf '\n' >&2
log "teardown complete for env=${ENV_NAME}. Retained resources are listed above."
exit 0
