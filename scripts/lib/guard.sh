# shellcheck shell=bash
#
# guard.sh — operator-safety guard functions, sourced by every operator script
# (requirements 14.32, 14.35, 14.40, 15.4, 15.5, 17.4).
#
# This is a SOURCED bash LIBRARY, not a standalone program. The operator scripts
# that mutate a live Environment — scripts/deploy.sh, scripts/teardown.sh,
# scripts/create-first-admin.sh, scripts/set-auth-secrets.sh and their kin —
#   source "$(dirname "$0")/lib/guard.sh"
# and then call these functions before they touch AWS. The library defines
# functions only; it runs no top-level logic and calls no AWS API at load time,
# so sourcing it is free of side effects.
#
# Caller conventions:
#   - The sourcing script owns `set -euo pipefail`; this library deliberately
#     does NOT set shell options, so it never changes the error-handling mode of
#     the caller. The functions are written to be robust either way.
#   - Because the library is sourced, an `exit` inside one of these functions
#     exits the CALLING operator shell. That is the intended behavior: a failed
#     guard must stop the operator script before it reaches any `cdk deploy`,
#     `aws` mutation or teardown. Callers therefore invoke the guards directly
#     (`require_interactive`), not in a subshell or behind `||`, so the exit
#     propagates.
#   - Call order matters: `require_interactive` first (it makes no AWS call),
#     then `require_env`, and only then `confirm_env` (which reads the operator's
#     typed answer from the TTY and does call `aws sts get-caller-identity`).
#
# Exit codes (fixed; deploy-gates.sh reserves 3 and 4 for exactly these guards,
# and 2 for a bad Environment, so the whole operator path shares one scheme):
#   2  bad Environment argument (not dev|demo, or not dev for a dev-only script)
#   3  not interactive — no controlling TTY on stdin, or $CI is set
#   4  typed-name confirmation mismatch
#
# Conventions: every expansion is quoted, all diagnostics go to stderr, no secret
# is ever echoed, and the exit codes above are used exactly.

# _guard_err <message...> — print a guard diagnostic to stderr, never stdout.
_guard_err() {
  printf 'guard: %s\n' "$*" >&2
}

# require_interactive — refuse to continue unless a human is at the terminal.
#
# Exits 3 (and explains on stderr) when stdin is not a TTY OR when $CI is
# non-empty. Makes NO aws call, so it is safe to call as the very first line of
# an operator script, before any credentials or region are resolved. These
# scripts must never run unattended (15.4, 15.5): a CI job (CI set) or a piped /
# redirected / agent session (no TTY) is refused here, before anything happens.
require_interactive() {
  if [ -n "${CI:-}" ]; then
    _guard_err "refusing to run unattended: \$CI is set." \
      "These operator scripts require an interactive terminal (15.4, 15.5)."
    exit 3
  fi

  if [ ! -t 0 ]; then
    _guard_err "refusing to run: stdin is not a terminal." \
      "Run this script interactively from a TTY (15.4, 15.5)."
    exit 3
  fi

  return 0
}

# require_env <env> [--dev-only] — validate the target Environment argument.
#
# Exits 2 (naming the expected values on stderr) unless <env> is an accepted
# Environment. By default both "dev" and "demo" are accepted. When the second
# argument is the flag "--dev-only", only "dev" is accepted and "demo" is
# refused with exit 2 — this is how the dev-only scripts refuse demo (14.35,
# 14.40). Makes no aws call.
require_env() {
  local env="${1:-}"
  local mode="${2:-}"

  if [ -z "${env}" ]; then
    _guard_err "missing Environment argument (expected 'dev' or 'demo')."
    exit 2
  fi

  case "${mode}" in
    "" | "--dev-only") ;;
    *)
      _guard_err "unknown option '${mode}' (expected '--dev-only' or none)."
      exit 2
      ;;
  esac

  if [ "${mode}" = "--dev-only" ]; then
    if [ "${env}" != "dev" ]; then
      _guard_err "invalid Environment '${env}' for this script (expected 'dev' only)."
      exit 2
    fi
    return 0
  fi

  if [ "${env}" != "dev" ] && [ "${env}" != "demo" ]; then
    _guard_err "invalid Environment '${env}' (expected 'dev' or 'demo')."
    exit 2
  fi

  return 0
}

# confirm_env <env> — the "type the name to confirm" guard (17.4).
#
# Prints the target Environment, the AWS account id (from
# `aws sts get-caller-identity --query Account --output text`) and the resolved
# region, then reads one line from the operator and exits 4 unless it matches the
# Environment name exactly. Reads the typed answer from the controlling terminal,
# so it must be called only AFTER require_interactive has passed. Nothing read or
# printed here is a secret: the account id and region are not sensitive, and the
# answer is compared, never logged.
confirm_env() {
  local env="${1:-}"

  if [ -z "${env}" ]; then
    _guard_err "confirm_env: missing Environment argument."
    exit 2
  fi

  # Resolve the account id through STS. A failure here (bad or missing
  # credentials) is fatal: we must not confirm a deploy against an unknown
  # identity. Only the account id is captured; no credential material is read.
  local account
  if ! account="$(aws sts get-caller-identity --query Account --output text 2>/dev/null)"; then
    _guard_err "could not resolve the AWS account (aws sts get-caller-identity failed)." \
      "Check your credentials before confirming the target Environment."
    exit 4
  fi

  if [ -z "${account}" ] || [ "${account}" = "None" ]; then
    _guard_err "aws sts get-caller-identity returned no account id." \
      "Check your credentials before confirming the target Environment."
    exit 4
  fi

  # Region: prefer the explicit AWS_REGION, then AWS_DEFAULT_REGION, then the
  # value configured for the active profile. Shown to the operator only.
  local region="${AWS_REGION:-${AWS_DEFAULT_REGION:-}}"
  if [ -z "${region}" ]; then
    region="$(aws configure get region 2>/dev/null || true)"
  fi
  if [ -z "${region}" ]; then
    region="(unset)"
  fi

  printf '\n' >&2
  printf 'You are about to act on:\n' >&2
  printf '  Environment: %s\n' "${env}" >&2
  printf '  AWS account: %s\n' "${account}" >&2
  printf '  Region:      %s\n' "${region}" >&2
  printf '\n' >&2
  printf 'Type the Environment name (%s) to confirm, anything else to abort: ' "${env}" >&2

  # Read one line from the terminal. Explicitly read from /dev/tty when it is
  # available so the prompt still works if the caller redirected stdin after the
  # require_interactive check.
  local answer=""
  if [ -r /dev/tty ]; then
    IFS= read -r answer </dev/tty || true
  else
    IFS= read -r answer || true
  fi

  if [ "${answer}" != "${env}" ]; then
    _guard_err "confirmation did not match '${env}'. Aborting; nothing was changed."
    exit 4
  fi

  return 0
}
